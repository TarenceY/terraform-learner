# `count` and number arithmetic — design

Date: 2026-12-21. Follows 2026-12-20-corpus-data-routes-design.md (PR #40),
and builds on that branch.

## Why

The beginner corpus (`tests/corpus/`, 17 snippets) shows what to support
next. `count` appears in 6 snippets and `count.index` in 3. `[*]` appears in 6,
and `length()` and `slice()` in 3 each. `for_each`, `each.*`, `dynamic`,
`toset`, `tomap` and `element` appear in none of them.

Two AI answers (`ai-two-az`, `ai-three-tier`) are refused today only for
`count`. The aim is that they go through, and the corpus score goes from 7 to
9 of 17. Neither has an `aws_instance`, so on the page they will show the
existing "No servers yet" message, not a map. Drawing a network without
servers is a separate piece of work and isn't part of this one (builder's
call, recorded here). The HashiCorp tutorials that use `count` are stopped first by the
registry VPC module, so this work won't move them, and that is expected.

## Goals

1. `count` on a resource makes one resource per copy, named
   `<type>.<name>[i]`. Each copy is drawn and checked like any other
   resource.
2. `count.index` inside a counted resource.
3. `[n]` indexing on lists and on counted resources, e.g.
   `var.cidrs[count.index]` and `aws_subnet.pub[count.index].id`.
4. `[*]` (and `.*`) on a counted resource: a list with one entry per copy.
5. `length()` of a list, a map or a counted resource. `slice(list, from, to)`.
6. Number arithmetic: `+ - * / %` and parentheses, on numbers only.
7. The corpus score rises, recorded in `SCORE.md`. `ai-two-az` and
   `ai-three-tier` go through, or are refused only for something outside this
   work.

## Non-goals

- `for_each`, `each.*`, `dynamic`, `toset`, `tomap`, `element`, `for`
  expressions. All stay refused by name.
- Conditionals (`a ? b : c`) and the operators that only feed them (`==`,
  `!=`, `<`, `>`, `<=`, `>=`, `&&`, `||`, `!`). All stay refused.
- `count` on a `module` block. It stays refused.
- `count` in the CLI. The plan-JSON path (`model.from_plan_dict`) refuses
  `count` by name as browser-only (see below).
- New map visuals. Copies look like any other subnet or server.

## Anti-goals

- Guessing. Any count, index or value the engine can't work out exactly is
  refused by name, with file, line and module.
- Arithmetic that turns into string maths. `"10" + 1`, `true + 1` and
  `null + 1` are refused, not coerced.

## Decided with the user

- Scope: `count` only, plus number arithmetic (option A of three).
- The CLI refuses `count` for now (option A).
- Build approach: expand each counted resource while the engine reads it
  (below). The alternatives were rejected. Copying the block's text N times
  makes error lines drift and can't resolve `[*]`. Expanding after the model
  is built is too late, because `count.index` changes values while they are
  read.

## Behaviour

### `count`
- `count` is worked out in the resource's module scope. It must be a whole
  number from 0 to 20.
  - It is refused by name if it is a `data` value, a resource attribute, not
    a whole number, negative, or above 20. The message for the last case
    says why: "a map with more than 20 copies of one resource stops being
    readable".
- `count = 0` means the resource doesn't exist, and no copy is drawn.
  References to it:
  - `[*]` gives `[]` and `length()` gives 0.
  - Any `[n]` index is refused as out of range.
- The copies are `aws_subnet.pub[0]` … `aws_subnet.pub[N-1]`, under the
  module prefix (`module.net.aws_subnet.pub[0]`).
  - The un-indexed address (`aws_subnet.pub`) is never a resource in the
    model.
  - A plain reference to a counted resource without an index or `[*]` is
    refused: "aws_subnet.pub has count, so pick a copy:
    aws_subnet.pub[0], or all of them with aws_subnet.pub[*]". This doesn't
    apply inside `length()`.
- Each copy's body is evaluated with `count.index` = i.
  - `count.index` anywhere outside a counted resource (a local, an output, a
    variable default, an uncounted resource) is refused by name.
- A resource's count is worked out the first time anything needs it and is
  remembered. Two counts that depend on each other are refused as a loop, in
  the same style as locals that refer back to themselves.

### Indexing and splat
- `[n]` on a list: `n` must be a whole number in range. An index out of range
  is refused, naming the expression and the list length.
  - `[n]` on a map with a string key is allowed: `var.m["a"]` reads like
    `lookup` with no default. A missing key is refused.
  - `[n]` on anything else is refused.
- `[n]` on a counted resource gives that copy; `.id` / `.arn` / any attribute
  after it works exactly as for a plain resource reference today.
- `aws_subnet.pub[*].id` (and `aws_subnet.pub.*.id`) gives a list of
  references, one per copy, in index order. Only identity or literal
  attributes after the splat, as today. A splat on anything that isn't a
  counted resource is refused, except for a resource with no `count`: there
  Terraform gives a one-item list, so the engine does too.
- `length(x)`: works on a list, a map, a string, or a counted resource (the
  copy count). `slice(list, from, to)`: whole numbers, 0 ≤ from ≤ to ≤
  length. Anything else is refused.

### Arithmetic
- `+ - * / %` with normal precedence (`* / %` before `+ -`), parentheses,
  and unary minus. Both sides must be numbers (int or float, not bool).
- `/` is real division, as in Terraform (`5 / 2` = 2.5). `%` follows
  Terraform's integer remainder, and is refused on non-integers. Dividing
  by zero is refused.
- A whole-number float result used as an index or a count (`4 / 2`) is
  accepted as that whole number. Any other float there is refused.
- In a string template, a whole-number float prints without ".0", the same
  rule as `_text` uses today.
- The comparison and logic operators listed above stay refused. When a `?`
  is present, the refusal still names "a conditional (? :)", as today.

### Map and page
- Copies appear on the map as separate subnets or servers. A server's label
  comes from its `Name` tag. Because arithmetic now works,
  `"public-${count.index + 1}"` reads "public-1". Otherwise the label is the
  name with its index, `pub[0]`.
- The duplicate-label check (`labels_clash`) and the module prefix on clashes
  still work with indexed names.
- Every copy points at the same block in the editor. `spans` maps each copy's
  address to the block's span, so clicking a stop on `web[1]` opens and
  highlights the `aws_instance "web"` block.
- Probes (connections in the table) are made per copy, as for any server.
  Connections table rows read `web[0] → internet`.

### Addresses with brackets
- `model.split_address` and the scene's `_label` must split on `.` only
  outside `[...]`. This covers indexes today and quoted keys later
  (`["10.0.1.0/24"]`).
- Every other place that splits an address on `.` is checked and fixed the
  same way: Python under `tfsandbox/`, TypeScript under `web/src/`. The
  builder lists the places it checked.

### CLI (plan-JSON path)
- `from_plan_dict` refuses a plan where any resource configuration has
  `count_expression` or `for_each_expression`. The message names the
  resource and says "isn't supported in the command line yet; the browser
  page reads it". The CLI and `watch` print it and exit 1, the same way a
  `RouteError` is handled.

### `count` on a resource type that isn't drawn
- A resource whose type isn't drawn (an S3 bucket, an `aws_db_instance`) is
  listed once under its plain name in `ignored`, as today. Its `count` is not
  worked out, so a `data` count there doesn't refuse anything. Checking the
  type therefore happens before checking `count`. References to its copies
  behave like references to any ignored resource today.

### What doesn't change
- `aws_route` folding, `data` handling and the 0.0.0.0/0 target rules work
  per copy unchanged. For example, a counted `aws_route_table_association`
  links each counted subnet to one table, and a counted `aws_route` folds onto
  the table its own `route_table_id` names.
- The test suites stay green, and the parity tests pass unchanged.

## Corpus and README
- Regenerate `SCORE.md` and update `passing.txt`. The PR shows the score
  before and after.
- README: `count` moves to "supported", with the 20-copy limit, the
  command-line note and the list of functions and operators. `for_each`,
  `dynamic`, conditionals and the comparison operators stay in the refused
  list.
- The home page claims only what works. Change it only if it lists refused
  constructs.

## Done when
- `python -m pytest -q` and `cd web && npm test` pass. The build works on
  Node ^20.19 || >=22.13.
- `ai-two-az` and `ai-three-tier` go through (or any remaining refusal is
  outside this scope and named in the PR).
- A browser check with the real engine (offline Pyodide setup), on a copy of
  `ai-two-az` with a counted `aws_instance "web"` (`count = 2`,
  `subnet_id = aws_subnet.public[count.index].id`) added in a test fixture.
  It shows two servers in two subnets, and clicking a stop on a copy opens
  the right block. The corpus snippet itself stays unedited.

## Left to the builder
- Where the expansion lives (`unfold.py` with helpers in `expr.py`, or a
  small new module).
- Parser structure for precedence (a precedence-climbing parser inside
  `_Parser` is expected).
- Wording of new refusals, in the house style.

## Approaches considered
- **Expand while reading (chosen):** evaluate `count` in scope, read the body
  once per copy with `count.index` set, and look counts up lazily for `[*]`
  and `length()`.
- **Copy the block's text N times before parsing (rejected):** error lines
  drift, cross-resource `[*]` can't be resolved, and it guesses at text.
- **Expand after building the model, like the route fold (rejected):**
  `count.index` affects values during evaluation, so this is too late.
