(() => {
    "use strict";

    const model = {
        id: "deepseek-official/deepseek-flash", api_model: "deepseek-flash",
        label: "deepseek-flash", provider: "deepseek-official", configured: true,
        reconstruction: true, context_window: 1048576, thinking_control: "deepseek",
        format: "DeepSeek V4.1 Flash official reference encoding", 
        format_source: "https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash/tree/main/encoding",
    };
    const base = new URL(".", document.currentScript.src);
    const toolLibrary = import(new URL("agent-tools.mjs?v=20261220a", base));
    window.slateTools = toolLibrary;
    // Connections come from the site-wide store (/js/llm): any provider can drive Slate. Only the
    // DeepSeek reference model is rebuilt token by token; every other connection is shown as API JSON.
    const llm = import("/js/llm/connect.mjs?v=20261221a");
    const CONN = "conn:";
    let catalogueCache = [model];
    let worker;
    let sequence = 0;
    const pending = new Map();
    let database;
    let sample;
    const memory = new Map();

    function reference(action, payload) {
        if (!worker) {
            worker = new Worker(new URL("slate-worker.mjs?v=20261220a", base), { type: "module" });
            worker.onmessage = ({ data }) => {
                const job = pending.get(data.id);
                if (!job) return;
                pending.delete(data.id);
                if (data.error) job.reject(new Error(data.error)); else job.resolve(data.result);
            };
            worker.onerror = () => {
                for (const job of pending.values()) job.reject(new Error("Cannot load the browser reference encoder."));
                pending.clear();
                worker.terminate();
                worker = null;
            };
        }
        const id = ++sequence;
        return new Promise((resolve, reject) => {
            pending.set(id, { resolve, reject });
            worker.postMessage({ id, action, payload });
        });
    }

    function openDatabase() {
        if (!database) {
            database = new Promise((resolve, reject) => {
                const request = indexedDB.open("trajectory-lab-public", 1);
                request.onupgradeneeded = () => request.result.createObjectStore("records", { keyPath: "id" });
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
            });
        }
        return database;
    }

    async function records(method, value) {
        try {
            const db = await openDatabase();
            const transaction = db.transaction("records", method === "put" ? "readwrite" : "readonly");
            const query = transaction.objectStore("records")[method](value);
            return await new Promise((resolve, reject) => {
                transaction.oncomplete = () => resolve(query.result);
                transaction.onabort = () => reject(transaction.error);
                transaction.onerror = () => reject(transaction.error);
            });
        } catch (error) {
            if (method === "put") return value.id;
            if (method === "get") return memory.get(value);
            return [...memory.values()];
        }
    }

    async function save(record) {
        memory.set(record.id, record);
        await records("put", record);
        return record;
    }

    async function savedRecords() {
        const stored = await records("getAll");
        const all = new Map(stored.map((record) => [record.id, record]));
        for (const [id, record] of memory) all.set(id, record);
        return [...all.values()];
    }

    async function exportableRuns() {
        const all = await savedRecords();
        return [...all.filter((record) => record.type === "agent_run" && record.turns.length),
            ...slateAtif.recoveredRuns(all)].sort((a, b) => b.created_at.localeCompare(a.created_at));
    }

    async function catalogue() {
        const { store, providerById } = await llm;
        const connected = store.listProfiles().filter((p) => p.model).map((p) => ({
            id: CONN + p.id, api_model: p.model, label: `${providerById(p.provider).label} · ${p.model}`,
            provider: p.provider, provider_label: providerById(p.provider).label, configured: true, reconstruction: false,
            context_window: null, thinking_control: "generic", format: `${providerById(p.provider).label} API`, connection: p.id,
        }));
        catalogueCache = [model, ...connected];
        return { models: catalogueCache, default: model.id };
    }

    const modelFor = (id) => catalogueCache.find((item) => item.id === id) || model;

    function draft(body) {
        const { messages, tools, thinking, effort, max_tokens } = body;
        const target = modelFor(body.model);
        if (!Array.isArray(messages) || !messages.length ||
            messages.some((item) => !item || !["system", "user", "assistant", "tool"].includes(item.role))) {
            throw new Error("messages must contain valid message roles.");
        }
        if (!Number.isInteger(max_tokens) || max_tokens < 1 || max_tokens > 8192) {
            throw new Error("The output limit must be an integer from 1 to 8192.");
        }
        if (messages.some((item, index) => item.prefix && (index !== messages.length - 1 || item.role !== "assistant"))) {
            throw new Error("prefix=true is only allowed on the last assistant message.");
        }
        if (!target.reconstruction && messages.some((item) => item.prefix)) {
            throw new Error("prefix=true is a DeepSeek feature; choose the DeepSeek reference model to use it.");
        }
        if (!target.reconstruction) {
            const request = {
                model: target.api_model,
                messages: messages.map((item) => Object.fromEntries(Object.entries(item).filter(([field]) => !field.startsWith("_")))),
                max_tokens,
            };
            if (thinking && effort) request.reasoning_effort = effort;
            if (tools?.length) request.tools = tools;
            return request;
        }
        const request = {
            model: model.api_model,
            messages: messages.map((item) => Object.fromEntries(Object.entries(item).filter(([field]) => !field.startsWith("_")))),
            max_tokens,
            thinking: { type: thinking ? "enabled" : "disabled" },
            reasoning_effort: effort,
        };
        if (tools?.length) request.tools = tools;
        if (max_tokens === 1) Object.assign(request, { logprobs: true, top_logprobs: 10 });
        return request;
    }

    async function preview(body) {
        const request = draft(body);
        const target = modelFor(body.model);
        if (!target.reconstruction) {
            return { evidence: "api_json", count: null, counts: {}, context_window: null, next_position: null, next_char: null,
                model_format: target.format, request_messages: request.messages, request_tools: request.tools || [], tokens: [], api_request: request };
        }
        if (body.thinking && body.effort === "high" && !body.tools?.length &&
            body.messages.length === 2 && body.messages[1].content === "What is 17×23?") {
            sample ??= fetch(new URL("slate-sample.json", base)).then((response) =>
                response.ok ? response.json() : null
            ).catch(() => null);
            const snapshot = await sample;
            if (snapshot && JSON.stringify(snapshot.messages) === JSON.stringify(body.messages)) {
                return { ...snapshot.preview, api_request: request };
            }
        }
        return { ...await reference("preview", body), api_request: request };
    }

    /** The reference model needs a DeepSeek connection; use the active one or any saved DeepSeek connection. */
    async function referenceConnection() {
        const { store, openConnectDialog, providerById } = await llm;
        const usable = (p) => p && p.provider === "deepseek" && store.keyFor(p.id);
        let profile = [store.activeProfile(), ...store.listProfiles()].find(usable);
        if (!profile) {
            const result = await openConnectDialog({ purpose: "The reference model is called through DeepSeek’s official API. Choose DeepSeek as the provider and enter a key." });
            profile = result?.profile;
            if (!usable(profile)) throw new Error("The reference model needs a DeepSeek connection with a key. Other providers appear in the model menu as API-only models.");
        }
        const base = (profile.baseUrl || providerById("deepseek").baseUrl).replace(/\/+$/, "").replace(/\/v1$/, "");
        return { base, key: store.keyFor(profile.id) };
    }

    async function connectedClient(target) {
        const { store, openConnectDialog } = await llm;
        const profile = store.getProfile(target.connection);
        let client = profile && store.clientFor(profile);
        if (!client) {
            const result = await openConnectDialog({ purpose: `Enter the key for ${target.label}.`, profileId: target.connection });
            client = result?.client;
        }
        if (!client) throw new Error("No key for " + target.label + ".");
        return client;
    }

    /** OpenAI-style wire messages (as edited in Slate) to the shared client's message shape. */
    function clientMessages(messages) {
        return messages.map((item) => {
            const out = { role: item.role, content: typeof item.content === "string" ? item.content : JSON.stringify(item.content ?? "") };
            if (item.tool_calls?.length) out.toolCalls = item.tool_calls.map((call) => ({ id: call.id, name: call.function?.name, arguments: call.function?.arguments ?? "{}" }));
            if (item.tool_call_id) out.toolCallId = item.tool_call_id;
            return out;
        });
    }

    async function generateConnected(body, target, { stream, signal, emit, agent, started }) {
        const input = await preview(body);
        const client = await connectedClient(target);
        const request = input.api_request;
        if (stream) emit({ type: "start", input });
        const reasoning = body.thinking && body.effort ? ({ max: "high" }[body.effort] || body.effort) : undefined;
        const result = await client.chat({
            messages: clientMessages(request.messages), maxTokens: request.max_tokens, reasoning,
            tools: request.tools?.map((tool) => ({ name: tool.function?.name, description: tool.function?.description, parameters: tool.function?.parameters })),
            stream,
        }, {
            signal,
            onEvent: (event) => {
                if (event.type === "text") emit({ type: "chunk", chunk: { choices: [{ delta: { content: event.delta } }] } });
                else if (event.type === "reasoning") emit({ type: "chunk", chunk: { choices: [{ delta: { reasoning_content: event.delta } }] } });
            },
        });
        const message = { role: "assistant", content: result.text, reasoning_content: result.reasoning || "" };
        if (result.toolCalls.length) message.tool_calls = result.toolCalls.map((call) => ({ id: call.id, type: "function", function: { name: call.name, arguments: call.arguments } }));
        const usage = result.usage ? { prompt_tokens: result.usage.input, completion_tokens: result.usage.output, total_tokens: result.usage.total,
            ...(result.usage.cachedInput != null ? { prompt_cache_hit_tokens: result.usage.cachedInput } : {}) } : null;
        const response = { model: result.model || target.api_model, choices: [{ index: 0, message, finish_reason: result.finish }], usage };
        return save({
            id: crypto.randomUUID(), type: "inference", created_at: new Date().toISOString(),
            model: response.model, model_key: target.id, provider: target.provider, agent,
            endpoint_url: result.request?.url, api_request: result.request?.body || request, input, response, generated: null,
            input_with_local_origins: body.messages, usage, finish_reason: result.finish,
            compaction_draft_id: body.compaction_draft_id, elapsed_ms: performance.now() - started,
            evidence: `Browser connects to ${target.provider_label} directly; the reply is normalised to the OpenAI message shape`,
        });
    }

    async function upstream(request, signal) {
        const { base, key } = await referenceConnection();
        const endpoint = base + (request.messages.at(-1).prefix ? "/beta" : "") + "/chat/completions";
        const response = await fetch(endpoint, {
            method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
            body: JSON.stringify(request), signal,
        });
        if (!response.ok) {
            const body = await response.json().catch(() => null);
            throw new Error(body?.error?.message || "DeepSeek HTTP " + response.status);
        }
        return { response, endpoint };
    }

    async function readStream(response, emit) {
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        const message = { role: "assistant", content: "", reasoning_content: "" };
        const tools = new Map();
        let buffer = "";
        let finish_reason = null;
        let usage = null;
        let complete = false;
        let metadata = {};
        try {
            while (!complete) {
                const { value, done } = await reader.read();
                if (done) break;
                buffer += value;
                let newline;
                while ((newline = buffer.indexOf("\n")) >= 0) {
                    const line = buffer.slice(0, newline).trim();
                    buffer = buffer.slice(newline + 1);
                    if (!line.startsWith("data:")) continue;
                    const text = line.slice(5).trim();
                    if (text === "[DONE]") { complete = true; break; }
                    const chunk = JSON.parse(text);
                    if (chunk.error) throw new Error(chunk.error.message || String(chunk.error));
                    metadata = { id: chunk.id ?? metadata.id, model: chunk.model ?? metadata.model };
                    usage = chunk.usage || usage;
                    for (const choice of chunk.choices || []) {
                        const delta = choice.delta || {};
                        message.content += delta.content || "";
                        message.reasoning_content += delta.reasoning_content || "";
                        finish_reason = choice.finish_reason || finish_reason;
                        for (const part of delta.tool_calls || []) {
                            const call = tools.get(part.index) || { type: "function", function: { name: "", arguments: "" } };
                            if (part.id) call.id = part.id;
                            call.function.name += part.function?.name || "";
                            call.function.arguments += part.function?.arguments || "";
                            tools.set(part.index, call);
                        }
                    }
                    emit({ type: "chunk", chunk });
                }
            }
        } finally {
            await reader.cancel().catch(() => {});
        }
        if (!complete && !finish_reason) throw new Error("The stream ended early.");
        if (tools.size) message.tool_calls = [...tools.entries()].sort(([a], [b]) => a - b).map(([, call]) => call);
        return { ...metadata, choices: [{ index: 0, message, finish_reason }], usage };
    }

    async function generate(body, { stream = false, signal, emit = () => {}, agent = null } = {}) {
        signal?.throwIfAborted();
        const started = performance.now();
        const target = modelFor(body.model);
        if (!target.reconstruction) {
            const record = await generateConnected(body, target, { stream, signal, emit, agent, started });
            if (body.compaction_draft_id) {
                const comparison = await records("get", body.compaction_draft_id);
                if (comparison?.type === "compaction_draft") await save({ ...comparison, submitted_call_id: record.id });
            }
            return record;
        }
        const input = await preview(body);
        const request = { ...input.api_request, ...(stream ? { stream: true, stream_options: { include_usage: true } } : {}) };
        const { response, endpoint } = await upstream(request, signal);
        if (stream) emit({ type: "start", input });
        const result = stream ? await readStream(response, emit) : await response.json();
        const choice = result.choices?.[0];
        const generated = await reference("generated", choice?.message || {}).catch(() => null);
        const record = await save({
            id: crypto.randomUUID(), type: "inference", created_at: new Date().toISOString(),
            model: result.model || model.api_model, model_key: model.id, provider: model.provider, agent,
            endpoint_url: endpoint, api_request: request, input, response: result, generated,
            input_with_local_origins: body.messages, usage: result.usage, finish_reason: choice?.finish_reason,
            compaction_draft_id: body.compaction_draft_id, elapsed_ms: performance.now() - started,
            evidence: stream ? "Browser connects to DeepSeek directly; the response is assembled from the stream" : "Browser connects to DeepSeek directly",
        });
        if (body.compaction_draft_id) {
            const comparison = await records("get", body.compaction_draft_id);
            if (comparison?.type === "compaction_draft") await save({ ...comparison, submitted_call_id: record.id });
        }
        return record;
    }

    async function runAgent(body, signal, emit) {
        const tools = await toolLibrary;
        const mode = body.tool_mode === "manual" ? "manual" : "automatic";
        const enabled = new Set((body.tools || []).map((tool) => tool?.function?.name).filter(Boolean));
        signal ??= new AbortController().signal;
        const messages = structuredClone(body.messages);
        const run = slateAtif.makeRun(body, new Date().toISOString(), crypto.randomUUID());
        let record;
        let iterations = 0;
        const max = 4;
        try {
            for (let iteration = 1; iteration <= max; iteration++) {
                signal?.throwIfAborted();
                emit({ type: "iteration_start", iteration, max_iterations: max });
                record = await generate({ ...body, messages: structuredClone(messages) }, {
                    signal, agent: { run_id: run.id, iteration, max_iterations: max },
                });
                iterations = iteration;
                const turn = slateAtif.makeTurn(record);
                run.turns.push(turn);
                await save(run);
                emit({ type: "model_done", iteration, record_id: record.id });
                const message = record.response?.choices?.[0]?.message;
                if (message) messages.push({ ...message, role: "assistant" });
                const calls = message?.tool_calls || [];
                if (!calls.length || iteration === max) {
                    run.status = calls.length ? "iteration_limit" : "completed";
                    break;
                }
                emit({ type: "tools_selected", count: calls.length });
                for (const call of calls) {
                    signal?.throwIfAborted();
                    const name = call.function?.name || "unknown tool";
                    emit({ type: "tool_pending", name, mode });
                    const { content, success, execution } = await tools.resolveToolCall(call, mode, enabled, signal);
                    messages.push({ role: "tool", tool_call_id: call.id, content,
                        _origin: execution === "manual" ? "Tool result filled in by a human" : "Tool result run automatically in the browser" });
                    turn.observations.push({ call_id: call.id, content, success, execution });
                    await save(run);
                    emit({ type: "tool_result", name, success, execution, characters: content.length });
                }
            }
        } catch (error) {
            run.status = signal?.aborted || error.name === "AbortError" ? "stopped" : "failed";
            throw error;
        } finally {
            if (run.turns.length) {
                run.ended_at = new Date().toISOString();
                await save(run);
            }
        }
        emit({ type: "done", record, messages, tools: body.tools, iterations });
    }

    function streamResponse(run, signal) {
        const encoder = new TextEncoder();
        const body = new ReadableStream({
            start(controller) {
                const emit = (event) => controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
                run(emit).then(() => controller.close()).catch((error) => {
                    if (signal?.aborted) controller.error(signal.reason);
                    else {
                        emit({ type: "error", error: error.message, cancelled: error.name === "AbortError" });
                        controller.close();
                    }
                });
            },
        });
        return new Response(body, { headers: { "Content-Type": "application/x-ndjson" } });
    }

    async function comparison(body) {
        const before = await records("get", body.before_record_id);
        if (before?.type !== "inference") throw new Error("Choose an inference record first.");
        const after = await preview({ ...body, max_tokens: 1, messages: body.after });
        return save({
            id: crypto.randomUUID(), type: "compaction_draft", created_at: new Date().toISOString(),
            before: before.input, after, after_messages: body.after, after_tools: body.tools,
            after_model: modelFor(body.model).id, after_thinking: body.thinking, after_effort: body.effort,
        });
    }

    window.slateFetch = async function (route, options = {}) {
        const body = options.body ? JSON.parse(options.body) : null;
        try {
            if (route === "/api/generate") {
                return streamResponse(async (emit) => emit({
                    type: "done", record: await generate(body, { stream: true, signal: options.signal, emit }),
                }), options.signal);
            }
            if (route === "/api/agent") return streamResponse((emit) => runAgent(body, options.signal, emit), options.signal);
            if (route === "/api/models") return Response.json(await catalogue());
            if (route === "/api/preview") return Response.json(await preview(body));
            if (route === "/api/call") return Response.json(await generate(body));
            if (route === "/api/import-trajectory") return Response.json(await reference("import", body));
            if (route === "/api/tokenize-field") return Response.json(await reference("field", body));
            if (route === "/api/compaction") return Response.json(await comparison(body));
            if (route === "/api/agent/exports") {
                const runs = await exportableRuns();
                return Response.json({ runs: runs.map((run) => ({
                    id: run.id, status: run.status, created_at: run.created_at, turns: run.turns.length,
                    title: typeof run.messages.findLast((message) => message.role === "user")?.content === "string"
                        ? run.messages.findLast((message) => message.role === "user").content.slice(0, 84) : "",
                })) });
            }
            if (route === "/api/agent/export") {
                const run = (await exportableRuns()).find((item) => item.id === body?.id);
                if (!run) throw new Error("There is no agent run to export.");
                return Response.json(slateAtif.build(run));
            }
            if (route === "/api/history") {
                const all = (await savedRecords()).filter((record) => record.type !== "agent_run");
                return Response.json({ records: all.sort((a, b) => b.created_at.localeCompare(a.created_at)).map((record) => ({
                    id: record.id, type: record.type, model: record.model, agent: record.agent,
                    created_at: record.created_at, prompt_tokens: record.usage?.prompt_tokens,
                    local_tokens: record.input?.count,
                })) });
            }
            if (route.startsWith("/api/record/")) {
                const id = route.slice("/api/record/".length);
                const record = memory.get(id) || await records("get", id);
                if (record) return Response.json(record);
            }
            return Response.json({ error: "This browser version does not support that API." }, { status: 404 });
        } catch (error) {
            return Response.json({ error: error.message }, { status: 400 });
        }
    };

    const connection = document.getElementById("connection");
    connection.onclick = async () => {
        const { openConnectDialog } = await llm;
        await openConnectDialog({ purpose: "Saved connections appear in Slate’s model menu. The DeepSeek reference model uses a DeepSeek connection." });
    };
    llm.then(({ store }) => {
        const paint = () => {
            const count = store.listProfiles().length;
            connection.textContent = count ? `Connections · ${count}` : "Connect a model";
            connection.classList.toggle("online", count > 0);
        };
        paint();
        store.onChange(paint);
    }).catch(() => { connection.textContent = "Connections unavailable"; });
})();
