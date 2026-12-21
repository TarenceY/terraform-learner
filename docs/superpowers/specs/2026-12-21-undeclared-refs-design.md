# Refuse plain references to undeclared resources (issue #12)

## Why
The engine's rule is "refuse, never guess". On master, `subnet_id = aws_subnet.nope.id`
still draws a map: the server lands in "No subnet". Terraform itself would reject
this file, so the map is misleading. Undeclared `data` blocks (#40) and indexed,
splat and `length()` references to undeclared resources (#41) are already refused.
Plain references are the gap.

## Goals
- Every reference to a resource the map reads is checked against the declared
  resources of its own module. If the resource isn't declared, the engine refuses,
  with file, line and module, in the wording #41 already uses:
  `"subnet_id" on aws_instance.app uses aws_subnet.nope, which isn't declared in the root module.`
- This covers every place the map reads: a direct attribute, a list
  (`vpc_security_group_ids`), a literal attribute (`aws_subnet.nope.availability_zone`),
  an attribute the map ignores (`tags`), a `local`, a `count`, a module output the
  map reads, and a reference inside a child module.
- A reference to a declared resource that isn't drawn (`aws_s3_bucket.logs.id`) still
  goes through.

## Non-goals
- Places the map never reads: an unused `output`, `depends_on`, `lifecycle`, an
  unused `local`. They aren't checked today for any kind of error. That's a
  separate, wider "check like `terraform validate`" ticket.
- The CLI over real `terraform plan` JSON. Terraform has already refused such
  files there. Its "isn't in this plan" check stays as it is.
- The web panel: the error keeps the `unsupported` kind, so `web/src/types.ts` and
  the panel don't change.

## Anti-goals
- Refusing a declared resource just because CloudVane doesn't draw it.
- An attribute the map ignores swallowing the refusal and drawing a map anyway.

## Approaches
1. **Check while reading (chosen).** `expr._resource` calls `_must_be_declared` for
   every reference, not only indexed and splat ones. It catches every place the map
   reads, names the attribute and line, and works per module. It's about one line.
2. Check after reading, in `hcl.py`, against the collected refs. Rejected: `tags`
   and other ignored attributes are dropped before the check sees them, and module
   prefixes make the comparison awkward.
3. Have `scope.resource()` return None for an undeclared name. Rejected: the
   refusal would be swallowed in ignored attributes, and the wording is wrong
   ("not in this module").

## Changes
- `tfsandbox/expr.py` `_resource`: check that the resource is declared for every
  reference. (When the referencing block comes before the `for_each` block, a
  plain reference to a `for_each` resource is now refused at the reference
  ("uses for_each on aws_subnet.fe") rather than at the `for_each` block. It
  still refuses, indexed references already behaved this way, and Terraform
  rejects a plain reference to a `for_each` resource anyway. Kept on purpose.)
- `tfsandbox/unfold.py`: the comment on `resource()` ("the gates stop on it") is
  out of date. Update it.
- Tests (`tests/test_unfold.py` or a new `tests/test_undeclared.py`), one each:
  - the plain `subnet_id` typo, with its line
  - a typo inside a list
  - a typo in a literal attribute
  - a typo in `tags`
  - a typo through a `local`
  - a typo inside a child module, named in that module
  - a declared S3 bucket that goes through
  - one end-to-end check that `web.run` returns kind `unsupported` with file and line
- `tests/test_nat.py::test_dangling_nat_reference_stops_instead_of_crashing`: the
  HCL typo is now refused. Keep the gate's coverage by building the dangling model
  without HCL, e.g. from a model whose NAT gateway is removed, which is what a plan
  path can produce. Add a separate assertion that the HCL typo is refused.
- README: one line saying a typo'd resource reference is refused with its line.
  Check `SCORE.md` and `passing.txt`. In a throwaway run, no corpus file changed.

## Left to the builder
- Where the new tests live, and how exactly the NAT test builds its dangling model.
- Whether `_count_of`'s now-redundant order of checks needs tidying (keep the behaviour).
