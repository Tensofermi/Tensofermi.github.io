"""Official-template context rendering from ATIF; historical inputs remain unverified."""
from __future__ import annotations

import hashlib
import json
import uuid
from functools import lru_cache
from pathlib import Path

from jinja2 import StrictUndefined
from jinja2.sandbox import ImmutableSandboxedEnvironment

REVISION = "2cba9e42aa026125f3ed06c6d98c1db82f7ca027"
TEMPLATE_SHA256 = "d959d804d5101b79a49b6ff1bf3c54cd5affa9a5a78c503d925f3090040b31c3"
TEMPLATE = Path(__file__).resolve().parent / "vendor/deepseek_v41_chat_template.jinja"
SOURCE_URL = f"https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash/blob/{REVISION}/chat_template.jinja"
USER_ANCHOR = '{{- "<｜User｜>" -}}'


def _supports_reference(model_name):
    model = str(model_name or "").strip().lower()
    # The public slate uses the API model name in its records and the
    # pinned V4.1 Flash encoder for its local reconstruction.
    return model in {"deepseek-flash", "deepseek-official/deepseek-flash"} or "deepseek-v4.1-flash" in model


def _recorded_tools(data, agent):
    if "tool_definitions" in agent:
        return agent["tool_definitions"]
    # Slate's first ATIF exporter only omitted this field for an empty tool list.
    if (agent.get("name") == "Trajectory Lab" and agent.get("version") == "1.0"
            and (data.get("extra") or {}).get("run_status") in
            {"running", "completed", "stopped", "failed", "iteration_limit", "incomplete"}):
        return []
    return None


def _raise(message):
    raise ValueError(message)


@lru_cache(maxsize=1)
def _templates():
    raw = TEMPLATE.read_bytes()
    if hashlib.sha256(raw).hexdigest() != TEMPLATE_SHA256:
        raise ValueError("The official template SHA256 does not match; rendering refused")
    source = raw.decode("utf-8")
    if source.count(USER_ANCHOR) != 1:
        raise ValueError("The official template’s User boundary has changed; refusing to guess the position")
    env = ImmutableSandboxedEnvironment(undefined=StrictUndefined)
    env.globals["raise_exception"] = _raise
    env.filters["tojson"] = lambda value, **kw: json.dumps(value, ensure_ascii=False, **kw)
    # The diagnostic marker locates a template boundary, not a role-like string
    # in the user's content. Removing it MUST reproduce the original rendering.
    traced = source.replace(USER_ANCHOR, '{{- _atif_prefix_marker -}}' + USER_ANCHOR)
    return env.from_string(source), env.from_string(traced)


def prefix(data, *, thinking=True, effort="max"):
    agent = data.get("agent") or {}
    if not _supports_reference(agent.get("model_name")):
        raise ValueError("The current template prefix reference supports only DeepSeek V4.1 Flash")
    if effort not in {"low", "medium", "high", "max"}:
        raise ValueError("Invalid reference reasoning_effort")
    tools = _recorded_tools(data, agent)
    if not isinstance(tools, list):
        raise ValueError("ATIF does not record agent.tool_definitions, so an empty tool set cannot be assumed")
    for tool in tools:
        if (not isinstance(tool, dict) or tool.get("type") != "function"
                or not isinstance(tool.get("function"), dict)
                or not isinstance(tool["function"].get("name"), str)):
            raise ValueError("agent.tool_definitions needs the standard type/function wrapper; keep hosted declarations in the extension field")
    messages, origins = [], []
    first_user = None
    for index, step in enumerate(data.get("steps") or []):
        if not isinstance(step, dict):
            raise ValueError("There are invalid steps before the first User, so the prefix cannot be confirmed")
        if ((step.get("extra") or {}).get("context_management") or {}).get("type") == "compaction":
            raise ValueError("There is a compaction control event before the first User, so the plain message prefix cannot be confirmed")
        role, content = step.get("source"), step.get("message")
        if role not in {"system", "user"} or not isinstance(content, str):
            raise ValueError("There are unmappable messages before the first User; concatenation refused")
        messages.append({"role": role, "content": content})
        origins.append(f"steps[{index}].message")
        if role == "user":
            first_user = {"step_index": index, "step_id": step.get("step_id"),
                          "source_field": origins[-1], "marker": "<｜User｜>"}
            break
    if first_user is None:
        raise ValueError("ATIF has no first User message that can be confirmed")
    kwargs = {"messages": messages, "tools": tools,
              "thinking_mode": "thinking" if thinking else "chat",
              "reasoning_effort": effort, "drop_thinking": False,
              "add_generation_prompt": False}
    plain, traced = _templates()
    rendered = plain.render(**kwargs)
    marker = "ATIF_PREFIX_BOUNDARY_" + uuid.uuid4().hex
    if marker in rendered:
        raise ValueError("Boundary marker conflict")
    marked = traced.render(**kwargs, _atif_prefix_marker=marker)
    if marked.count(marker) != 1 or marked.replace(marker, "", 1) != rendered:
        raise ValueError("Boundary instrumentation changed the template text; display refused")
    text = marked.split(marker, 1)[0]
    if not rendered.startswith(text + first_user["marker"]):
        raise ValueError("The official User boundary check failed")
    provider = (agent.get("extra") or {}).get("provider_tool_declarations") or []
    return {"evidence": "local_official_template_reference",
            "historical_request_verified": False, "server_input_ids_verified": False,
            "prefix": text, "characters": len(text), "first_user": first_user,
            "settings": {k: v for k, v in kwargs.items() if k not in {"messages", "tools"}},
            "settings_source": "Reference settings chosen by the user; they do not mean the historical request settings were verified",
            "input_fields": origins, "function_tools": len(tools),
            "unrendered_provider_tools": provider,
            "tool_definitions_provenance": (agent.get("extra") or {}).get("tool_definitions_provenance"),
            "template": {"revision": REVISION, "sha256": TEMPLATE_SHA256, "url": SOURCE_URL},
            "boundary_text_invariance": True,
            "note": "Rendered from the fields ATIF records; system messages are not merged, no steps are added, and hosted declarations are not converted to function tools."}


# One canonical rendering backs the readable H sequence and paged model context.
def _text(value):
    """Readable text for any message body: plain strings, content-part lists, or other JSON."""
    if isinstance(value, str):
        return value
    if isinstance(value, list) and value and all(isinstance(part, dict) for part in value):
        out = []
        for part in value:
            kind = part.get("type", "")
            if isinstance(part.get("text"), str):
                out.append(part["text"])
            elif "image" in kind:
                out.append("[image]")
            else:
                out.append(json.dumps(part, ensure_ascii=False))
        return "\n".join(out)
    return json.dumps(value, ensure_ascii=False, indent=2)


def _messages(data, selection, strict=True):
    import copy
    messages, choices, excluded = [], [], []
    for i, step in enumerate(data.get("steps") or []):
        role, extra = step.get("source"), step.get("extra") or {}
        field = f"steps[{i}]"
        if role == "agent":
            choices.append({"value": "before:" + str(step["step_id"]),
                            "label": "Before generation · step " + str(step["step_id"])})
    valid = {x["value"] for x in choices} | {"all"}
    if selection not in valid:
        raise ValueError("Invalid model-context generation position")
    target_step = None
    for i, step in enumerate(data.get("steps") or []):
        role, extra = step.get("source"), step.get("extra") or {}
        field = f"steps[{i}]"
        if role == "agent" and selection == "before:" + str(step["step_id"]):
            target_step = step["step_id"]
            break
        if (extra.get("context_management") or {}).get("type") == "compaction":
            if strict:
                raise ValueError("An archive containing compaction control events is not a single context; choose a split window or a real request snapshot")
            messages.append({"role": "system", "content": "[context compaction] " + _text(step.get("message") or ""),
                             "_fields": [field], "_step": step.get("step_id"), "_parts": [{"text": _text(step.get("message") or ""), "field": field}]})
            continue
        if role in {"system", "user"} or (not strict and role not in {"agent"}):
            content = step.get("message")
            if not isinstance(content, str):
                if strict:
                    raise ValueError("The model context currently supports only text messages")
                content = _text(content if content is not None else "")
            if role not in {"system", "user"}:
                content = f"[{role or 'unknown source'}] " + content
                role = "user"
            messages.append({"role": role, "content": content,
                             "_fields": [field + ".message"], "_step": step.get("step_id"),
                             "_parts": [{"text": content, "field": field + ".message"}]})
        elif role == "agent":
            msg = {"role": "assistant", "content": step.get("message") or "",
                   "reasoning_content": step.get("reasoning_content") or "",
                   "_fields": [field], "_step": step.get("step_id")}
            if not isinstance(msg["content"], str) or not isinstance(msg["reasoning_content"], str):
                if strict:
                    raise ValueError("The model context currently supports only text output")
                msg["content"], msg["reasoning_content"] = _text(msg["content"]), _text(msg["reasoning_content"])
            calls = []
            for call in step.get("tool_calls") or []:
                args = call.get("arguments")
                if isinstance(args, str):
                    try:
                        args = json.loads(args)
                    except ValueError:
                        if strict:
                            raise ValueError("Tool arguments must be a JSON object")
                if not isinstance(args, dict) and strict:
                    raise ValueError("Tool arguments must be a JSON object")
                calls.append({"id": call.get("tool_call_id") or "", "type": "function",
                              "function": {"name": call.get("function_name") or "tool", "arguments": copy.deepcopy(args)}})
            if calls:
                msg["tool_calls"] = calls
            messages.append(msg)
            for j, item in enumerate((step.get("observation") or {}).get("results") or []):
                origin = field + f".observation.results[{j}].content"
                if (item.get("extra") or {}).get("model_visible") is False:
                    excluded.append(origin)
                    continue
                content = item.get("content")
                if not isinstance(content, str):
                    if strict:
                        raise ValueError("A tool result body is missing, so the full model context cannot be built")
                    content = "(no result recorded)" if content is None else _text(content)
                messages.append({"role": "tool", "content": content,
                                 "tool_call_id": item.get("source_call_id") or "",
                                 "_fields": [origin], "_step": step.get("step_id")})
        elif strict:
            raise ValueError("Unmappable ATIF role: " + str(role))
    if not messages:
        raise ValueError("The model context is empty")
    leading = 0
    while leading < len(messages) and messages[leading]["role"] == "system":
        leading += 1
    if leading:
        parts = [part for msg in messages[:leading] for part in msg["_parts"]]
        messages = [{"role": "system", "content": "\n\n".join(p["text"] for p in parts),
                     "_parts": parts, "_fields": [p["field"] for p in parts],
                     "_step": messages[0]["_step"]}] + messages[leading:]
    return messages, choices, excluded, target_step


def _context_template():
    # Asset hash verification is shared with the prefix renderer.
    _templates()
    source = TEMPLATE.read_text()
    anchors = {
        '{%- set idx = loop.index0 -%}': '{{- _trace("message", idx, m) -}}',
        '{{- content or "" -}}': '{{- _trace("content", idx, m) -}}',
        r'{{- "\n\n" ~ render_tools(m.tools) -}}': '{{- _trace("tools", idx, m) -}}',
        '{{- ((m.reasoning_content if m.get("reasoning_content") is not none else m.get("thinking")) or "") ~ "</think>" -}}': '{{- _trace("reasoning", idx, m) -}}',
        r'{{- "\n\n<" ~ DSML ~ " calls>\n" ~ tcs.lines | join("\n") ~ "\n</" ~ DSML ~ " calls>" -}}': '{{- _trace("calls", idx, m) -}}',
        '{{- "<｜Assistant｜>" ~ ("<think>" if thinking and (not effective_drop or idx >= state.last_user) else "</think>") -}}': '{{- _trace("generation", idx, m) -}}',
    }
    for anchor, marker in anchors.items():
        expected = 2 if anchor == '{{- content or "" -}}' else 1
        if source.count(anchor) != expected:
            raise ValueError("The official template structure has changed; refusing to guess the text segments")
        source = source.replace(anchor, (anchor + marker) if 'set idx' in anchor else (marker + anchor))
    env = ImmutableSandboxedEnvironment(undefined=StrictUndefined)
    env.globals["raise_exception"] = _raise
    env.filters["tojson"] = lambda value, **kw: json.dumps(value, ensure_ascii=False, **kw)
    return env.from_string(source)


_context_template = lru_cache(maxsize=1)(_context_template)


def _reference_blocker(data):
    """Why the pinned DeepSeek template cannot render this file, or None if it can."""
    agent = data.get("agent") or {}
    if not _supports_reference(agent.get("model_name")):
        return "the pinned chat template belongs to DeepSeek V4.1 Flash, and this file was recorded with " + (str(agent.get("model_name") or "an unnamed model"))
    tools = _recorded_tools(data, agent)
    if not isinstance(tools, list):
        return "the file does not record its tool definitions"
    for tool in tools:
        if not isinstance(tool, dict) or tool.get("type") != "function" or not isinstance(tool.get("function"), dict) \
                or not isinstance(tool["function"].get("name"), str) or not tool["function"]["name"]:
            return "the tool definitions are not in the standard type/function format"
    try:
        _messages(data, "all", strict=True)
    except ValueError as exc:
        return str(exc)
    return None


GENERIC_TITLES = {"S": "System", "U": "User", "R": "Reasoning", "M": "Assistant", "T": "Tool calls", "O": "Tool result"}


def generic_context(data, *, selection="all", reason=""):
    """The conversation as a chat-messages array, for any model. No template, no special tokens."""
    agent = data.get("agent") or {}
    messages, choices, excluded, target = _messages(data, selection, strict=False)
    pieces = []

    def add(symbol, label, body, fields, step):
        if body:
            pieces.append({"symbol": symbol, "title": label, "text": f"[{label}]\n{body}\n\n", "provenance": list(fields), "step_id": step})

    tools = agent.get("tool_definitions")
    if isinstance(tools, list) and tools:
        add("S", "Tool definitions", json.dumps(tools, ensure_ascii=False, indent=2), ["agent.tool_definitions"], None)
    for msg in messages:
        fields, step = msg.get("_fields", []), msg.get("_step")
        role = msg["role"]
        if role == "system":
            add("S", "System", msg["content"], fields, step)
        elif role == "user":
            add("U", "User", msg["content"], fields, step)
        elif role == "tool":
            add("O", "Tool result" + (" · " + msg["tool_call_id"] if msg.get("tool_call_id") else ""), msg["content"], fields, step)
        else:
            add("R", "Reasoning", msg.get("reasoning_content") or "", [x + ".reasoning_content" for x in fields], step)
            add("M", "Assistant", msg.get("content") or "", [x + ".message" for x in fields], step)
            calls = msg.get("tool_calls") or []
            if calls:
                lines = [f"{c['function']['name']}({json.dumps(c['function']['arguments'], ensure_ascii=False)})" + (f"  # {c['id']}" if c.get("id") else "") for c in calls]
                add("T", "Tool calls", "\n".join(lines), [x + ".tool_calls" for x in fields], step)
    if selection != "all":
        pieces.append({"symbol": "M", "title": "Next: assistant", "text": "[Assistant]\n", "provenance": ["generation position"], "step_id": target})
    text = "".join(p["text"] for p in pieces)
    digest = hashlib.sha256(text.encode()).hexdigest()
    counts, offset, blocks = {}, 0, []
    for piece in pieces:
        symbol = piece["symbol"]; index = counts.get(symbol, 0); counts[symbol] = index + 1
        blocks.append({"key": "CTX_" + digest[:10] + "_" + symbol + str(index), "symbol": symbol, "index": index,
                       "title": piece["title"], "role": {"S": "system", "O": "tool", "U": "user"}.get(symbol, "assistant"),
                       "state": "rendered", "step_id": piece["step_id"], "text": piece["text"], "chars": len(piece["text"]),
                       "provenance": piece["provenance"], "items": [],
                       "notation": ("S" if symbol == "S" and index == 0 else symbol + str(index).translate(str.maketrans("0123456789", "₀₁₂₃₄₅₆₇₈₉"))),
                       "rendered_context": True, "context_start": offset, "context_end": offset + len(piece["text"]),
                       "evidence": "chat_messages_from_atif"})
        offset += len(piece["text"])
    return {"id": digest, "text": text, "blocks": blocks, "counts": counts,
            "choices": [{"value": "all", "label": "Full window (including generated output)"}] + choices,
            "selection": selection, "settings": {},
            "profile": {"format": "chat_messages", "model_name": agent.get("model_name"),
                        "note": "Messages in the order a chat API receives them, labelled by role. Each provider wraps them in its own template, which this file does not record.",
                        "template_reference": "not used: " + reason if reason else "not used",
                        "historical_inputs_verified": False},
            "template": None, "unrendered_provider_tools": (agent.get("extra") or {}).get("provider_tool_declarations") or [],
            "excluded_model_invisible_fields": excluded, "trace_text_invariance": True, "h_text_sha256": digest}


def model_context(data, *, thinking=True, effort="max", selection="all", format="auto"):
    """Template-exact text for DeepSeek V4.1 Flash records; a role-labelled message view for everything else."""
    import copy
    import re
    agent = data.get("agent") or {}
    blocker = _reference_blocker(data)
    if format == "messages" or blocker:
        return generic_context(data, selection=selection, reason=blocker or "the message view was chosen")
    if effort not in {"low", "medium", "high", "max"}:
        raise ValueError("Invalid reasoning_effort")
    tools = copy.deepcopy(_recorded_tools(data, agent))
    for tool in tools:
        fn = tool["function"]
        ordered = {key: fn[key] for key in ["name", "description", "parameters", "strict"] if key in fn}
        ordered.update({key: value for key, value in fn.items() if key not in ordered})
        tool["function"] = ordered
    messages, choices, excluded, target = _messages(data, selection)
    plain_messages = [{k: v for k, v in msg.items() if not k.startswith("_")} for msg in messages]
    add_prompt = selection != "all" and messages[-1]["role"] in {"user", "tool"}
    kwargs = dict(messages=plain_messages, tools=tools, thinking_mode="thinking" if thinking else "chat",
                  reasoning_effort=effort, drop_thinking=False, add_generation_prompt=add_prompt)
    rendered = _templates()[0].render(**kwargs)
    annotated = copy.deepcopy(messages)
    for msg in annotated:
        if msg["role"] == "user":
            msg["content"] = [{"type": "text", "text": msg["content"], "_fields": msg["_fields"]}]
    records = []
    nonce = "ATIFCTX_" + uuid.uuid4().hex + "_"
    if nonce in rendered:
        raise ValueError("Rendering boundary marker conflict")
    def trace(kind, index, message):
        marker = nonce + str(len(records)) + "_"
        records.append({"marker": marker, "kind": kind, "index": index, "message": message})
        return marker
    marked = _context_template().render(**{**kwargs, "messages": annotated}, _trace=trace)
    pattern = re.compile(re.escape(nonce) + r"\d+_")
    matches = list(pattern.finditer(marked))
    if len(matches) != len(records) or pattern.sub("", marked) != rendered:
        raise ValueError("Segment instrumentation changed the model text; display refused")
    removed = 0
    for record, match in zip(records, matches):
        if record["marker"] != match.group():
            raise ValueError("Template boundary order mismatch")
        record["offset"] = match.start() - removed
        removed += len(match.group())
    result_messages = {r["index"]: r["message"] for r in records if r["kind"] == "message"}
    tool_origins = {m.get("tool_call_id"): m for m in messages if m["role"] == "tool"}
    pieces = []
    def add(symbol, title, text, fields=(), step=None, header=False):
        if text:
            pieces.append({"symbol": symbol, "title": title, "text": text,
                           "provenance": list(fields), "step_id": step, "header": header})
    first = records[0]["offset"] if records else len(rendered)
    add("S", "Protocol and system prefix", rendered[:first], ["template.BOS"], header=True)
    for n, record in enumerate(records):
        end = records[n + 1]["offset"] if n + 1 < len(records) else len(rendered)
        text = rendered[record["offset"]:end]
        msg, kind = record["message"], record["kind"]
        fields, step = msg.get("_fields", []), msg.get("_step")
        role = msg["role"]
        if kind == "content" and role == "system":
            parts = msg.get("_parts") or [{"text": msg.get("content") or "", "field": "template.empty_system"}]
            merged = "\n\n".join(p["text"] for p in parts)
            if not text.startswith(merged):
                raise ValueError("System text boundary mismatch")
            offset = 0
            for j, part in enumerate(parts):
                part_text = ("\n\n" if j else "") + part["text"]
                add("S", "Base system instructions" if j == 0 else "Skills and system notes", part_text, [part["field"]], step)
                offset += len(part_text)
            add("S", "System format", text[offset:], ["template.system"], step)
        elif kind == "tools":
            add("S", "Tool definitions · rendered by the official template", text, ["agent.tool_definitions", "template.render_tools"])
        elif kind == "generation":
            next_msg = result_messages.get(record["index"] + 1, {})
            add("R" if thinking else "M", "Reasoning" if thinking else "Assistant content", text,
                ["template.assistant_generation_prefix"], next_msg.get("_step", target))
        elif kind == "reasoning":
            add("R", "Reasoning", text, [x + ".reasoning_content" for x in fields], step)
        elif kind == "calls":
            add("T", "Tool calls · DSML", text, [x + ".tool_calls" for x in fields], step)
        elif kind == "content" and role == "assistant":
            add("M", "Assistant content", text, [x + ".message" for x in fields], step)
        elif kind == "message" and role == "user":
            blocks = msg.get("content_blocks") or []
            sources = []
            for block in blocks:
                sources += block.get("_fields") or tool_origins.get(block.get("tool_use_id"), {}).get("_fields", [])
            is_tools = bool(blocks) and all(b["type"] == "tool_result" for b in blocks)
            add("O" if is_tools else "U", "Tool result" if is_tools else "User-side input", text, sources)
        elif role == "system":
            add("S", "Protocol and system prefix", text, ["template.system_header"], step, header=True)
        else:
            add("M", "Model format", text, ["template.transition"], step)
    folded = []
    for piece in pieces:
        if folded and folded[-1]["header"] and piece["symbol"] == "S":
            previous = folded.pop()
            piece = {**piece, "text": previous["text"] + piece["text"],
                     "provenance": previous["provenance"] + piece["provenance"]}
        elif folded and piece["symbol"] in {"R", "M"} and folded[-1]["symbol"] == piece["symbol"] and folded[-1]["step_id"] == piece["step_id"]:
            previous = folded.pop()
            piece = {**piece, "text": previous["text"] + piece["text"],
                     "provenance": previous["provenance"] + piece["provenance"]}
        folded.append(piece)
    if "".join(p["text"] for p in folded) != rendered:
        raise ValueError("Sequence H does not match the model context")
    digest = hashlib.sha256(rendered.encode()).hexdigest()
    counts, offset, blocks = {}, 0, []
    for piece in folded:
        symbol = piece["symbol"]; index = counts.get(symbol, 0); counts[symbol] = index + 1
        blocks.append({"key": "CTX_" + digest[:10] + "_" + symbol + str(index), "symbol": symbol,
                       "index": index, "title": piece["title"], "role": "system" if symbol == "S" else "tool" if symbol == "O" else "user" if symbol == "U" else "assistant",
                       "state": "rendered", "step_id": piece["step_id"], "text": piece["text"],
                       "chars": len(piece["text"]), "provenance": piece["provenance"], "items": [],
                       "notation": ("S" if symbol == "S" and index == 0 else symbol + str(index).translate(str.maketrans("0123456789", "₀₁₂₃₄₅₆₇₈₉"))),
                       "rendered_context": True, "context_start": offset, "context_end": offset + len(piece["text"]),
                       "evidence": "rendered_from_atif_not_historical_request"})
        offset += len(piece["text"])
    return {"id": digest, "text": rendered, "blocks": blocks, "counts": counts,
            "choices": [{"value": "all", "label": "Full window (including generated output)"}] + choices,
            "selection": selection, "settings": {"thinking": thinking, "effort": effort},
            "profile": {"merge_initial_systems": "join with two newlines in original order",
                        "function_field_order": ["name", "description", "parameters", "strict"],
                        "historical_inputs_verified": False, "reference_only": True},
            "template": {"revision": REVISION, "sha256": TEMPLATE_SHA256, "url": SOURCE_URL},
            "unrendered_provider_tools": (agent.get("extra") or {}).get("provider_tool_declarations") or [],
            "excluded_model_invisible_fields": excluded, "trace_text_invariance": True,
            "h_text_sha256": digest}


def context_page(context, start=0, limit=24000):
    total = len(context["text"])
    if start < 0 or start > total or not 1 <= limit <= 32000:
        raise ValueError("Invalid context page range")
    end = min(total, start + limit)
    return {"id": context["id"], "text": context["text"][start:end], "start": start, "end": end,
            "total_characters": total, "page_size": limit, "pages": max(1, (total + limit - 1) // limit),
            "choices": context["choices"], "selection": context["selection"],
            "settings": context["settings"], "profile": context["profile"], "template": context["template"],
            "unrendered_provider_tools": context["unrendered_provider_tools"],
            "excluded_model_invisible_fields": context["excluded_model_invisible_fields"],
            "trace_text_invariance": True, "h_text_sha256": context["h_text_sha256"]}


def context_view(context, archive):
    meta = dict(archive["meta"])
    meta.update(model_context=context["id"], counts=context["counts"],
                compactions=0, warnings=["Rebuilt with the selected rules; historical requests have not been verified one by one"],
                rendering_profile=context["profile"])
    blocks = []
    for block in context["blocks"]:
        item = dict(block);item["text"] = block["text"][:6000];item["truncated"] = block["chars"] > 6000
        blocks.append(item)
    return {"meta": meta, "blocks": blocks, "requests": [], "compactions": [],
            "notes": {"archive": "Sequence H is a readable segmentation of the same model-context text; the concatenated full text has the same SHA256 as the model context.",
                      "request": "Rebuilt from the selected request adaptation rules and the official template; not presented as the actual historical request.",
                      "tokens": "Character ranges are shown; character counts and block counts are never treated as token counts.",
                      "narrative": "Segments are for reading only; tool positions and control markers are decided by the official template."}}
