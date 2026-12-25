# Conditionals Implementation Plan

**Goal:** `a ? b : c`, comparisons and logic are read when they can be worked out exactly, and refused by name when they can't.

**Architecture:** `expr.py` parses them (precedence climbing) and evaluates them. A new `convert.py` holds Terraform's type rules: turning a value into a variable's type, and two branches into one type. `unfold.py` uses it for variables and lets a null variable be compared.

**Spec:** `docs/superpowers/specs/2026-12-25-conditionals-design.md`

- [ ] **Task 1: tests.** New `tests/test_conditionals.py`: a table of expressions with the answers Terraform gave, every refusal, and whole projects. Move the old "conditionals are refused" cases.
- [ ] **Task 2: types.** `convert.py`; `unfold._var` uses it. Add it to `PY_MODULES`.
- [ ] **Task 3: expressions.** Parser and evaluator, until the tests pass.
- [ ] **Task 4: real Terraform.** Compare the engine with Terraform 1.9.8 and 1.17.3 on generated expressions, outside the repo.
- [ ] **Task 5: corpus, page and docs.** Regenerate `SCORE.md`; smoke-test in Pyodide; README; CLAUDE.md's "next in Lane B".
