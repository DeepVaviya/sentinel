# Phase 8 incident Copilot

## Investigate a live incident

1. Choose the project and environment in Sentinel. Open **Live Incidents** and select **Ask Copilot**. The Copilot page also lists the project's latest 100 incidents, filtered by environment. Its evidence follows the selected incident's lifetime regardless of chart range.
2. Ask about the peak, recovery, likely cause, failed dependencies, error entries or next checks. Shortcuts submit immediately. The recorded facts panel shows the selected rule's last reading and threshold.
3. Follow a numbered link to inspect its excerpt. A high-ranked lead is a hypothesis. A runbook describes checks that an operator can perform. Neither proves why the incident happened.
4. Check **Add a local Qwen explanation** before asking to see a short interpretation alongside the evidence. Cancel stops waiting for the model and leaves the preview visible. Switching incidents clears the conversation. See [Phase 8.5](phase-8.5.md) for follow-ups, replay, impact, comparisons and postmortems.

## Data and privacy

The session and incident-read permission protect the endpoint. The server resolves the organization and verifies the project and incident before retrieval. The Copilot reads live records only. It cannot run commands, approve actions, change records or retrieve simulated incidents.

Retrieval uses keyword overlap, question intent and the incident rule. Sources include recorded values, opening and resolution entries, saved dependency summaries, the leading hypothesis, the opening model assessment when present and reviewed Markdown sections. The log query projects only kind, severity and HTTP status for up to 100 recent entries from the same organization, project, environment and service in the two minutes ending at opening. Retention or missing samples can limit the evidence.

No vector database, new collection or migration is needed. Keep the reviewed Markdown files in the repository's docs directory when deploying. Missing files omit those sources. No question history is persisted by Sentinel. Do not enter secrets or personal information. Pattern-based redaction cannot recognize every sensitive string.

## Optional generation

Use `ollama list` to verify that `qwen2.5:1.5b` is installed. For the older model, set `SENTINEL_COPILOT_MODEL=qwen:latest` before starting the backend. The API contacts only local Ollama on 127.0.0.1 port 11434 with redirects disabled. The generation request contains the question and one focused excerpt to avoid mixing unrelated counts. No raw log messages, session credentials or trace payloads are requested. Setting `SENTINEL_COPILOT=false` disables generation while retaining retrieval.

One generation runs at a time per backend process with a 30-second deadline, 96 generated tokens and a 32 KiB response limit. Ollama keeps the model warm for 90 seconds. Sentinel checks the complete reply before displaying any generated text. It rejects invalid citations, some numeric and unit mismatches, verbatim repeats and unqualified hypotheses. These checks cannot establish semantic correctness. Verify the source before acting.

After authorization and fresh retrieval, up to 64 accepted interpretations can be reused in process memory for two minutes. Keys include the model, user, organization, project, incident, question, highlighted excerpt and ordered sources. Updated evidence forces a cache miss. Failed generations are never cached.

## Local CPU measurements

The old 4B model took about 73 seconds on one recovery question and timed out at 90 seconds in Chrome. On the same laptop the smaller model with the old multi-source prompt passed validation on one of four questions. The table shows a subsequent warm-model run using the focused prompt on the same resolved MongoDB incident. These are individual backend timings including retrieval, measured without the browser.

| Question | Evidence alone | With local generation | Result |
| --- | ---: | ---: | --- |
| Recovery | 18 ms | 5.89 s | Preserved 75 seconds, four evaluations and 14 ms |
| Failed dependencies | 15 ms | 4.97 s | Verbatim repeat suppressed |
| Likely cause | 10 ms | 4.27 s | Tentative MongoDB explanation |
| Next check | 16 ms | 2.01 s | Suggested checking shared connectivity |

A repeated recovery request took 27 ms with the answer cache. An earlier cold start with the smaller model took about 12 seconds including model load. This small test covers a single incident and does not establish general accuracy or a speed guarantee.

## Focused verification

With the test MongoDB available on port 27018, run these from the repository root.

```powershell
npm run test:api -- src/tests/copilot.test.ts src/tests/phase7.test.ts
npm run test:web -- src/features/live/copilot.test.ts src/features/live/analysis.test.ts
```

The tests mock model responses. For a live check, compare the recovery answer with the selected resolved incident, follow its citation, and select a different incident. Confirm the prior answer disappears. During optional generation check that the evidence remains readable and the model result or fallback is labeled.
