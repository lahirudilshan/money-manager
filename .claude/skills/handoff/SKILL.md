---
name: handoff
description: Save a short handoff note of the current task so the user can /clear and resume in a fresh, cheap session. Use when the user types /handoff, says they are switching tasks, or asks to save state before clearing. Also use /handoff resume at the start of a fresh session to pick the note back up.
---

# Handoff

Long sessions are expensive: every turn resends the whole conversation. This
skill shrinks the conversation to a ~30-line note so the user can `/clear`.

## `/handoff` (save)

Overwrite `.claude/handoff.md` with this, and nothing else:

```
# Handoff — <date>
Task: <one line: what the user asked for>
Status: <done / in progress / blocked on X>
Done: <bullets, file paths with what changed — no code>
Next: <numbered concrete next steps>
Gotchas: <only things learned this session that the code doesn't show>
Verify with: <exact commands still to run>
```

Rules:
- Max ~30 lines. Paths, not code. No recap of things already in git or memory.
- If something learned is durable (true beyond this task), save it to memory
  instead, per the memory rules.
- Then tell the user, in one line: "Saved. Run `/clear` — the note loads automatically."

## `/handoff resume`

Read `.claude/handoff.md`, state the task and next step in one or two lines,
and continue. Read only the files the note names — don't re-explore the repo.
Delete the note once the task is done.
