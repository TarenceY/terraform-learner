# Conditionals (`a ? b : c`): design

Date: 2026-12-25. Issue #45. Replaces the earlier decision to refuse them
(`2026-12-21-count-design.md`, "Non-goals").

## The decision

**CloudVane reads a conditional when it can work out the condition exactly,
wherever the conditional is written. Otherwise it refuses, and says what in
the condition it couldn't work out.**

The owner asked for this ticket to be built, which rules out "keep refusing".
They didn't choose between the other two options. The choice below is Claude's.

| Option | For | Against |
|---|---|---|
| Keep refusing | No risk | Ruled out |
| **Any place, known condition (chosen)** | Same rule as every other expression: exact or refused | Needs exact variable types (below) |
| Only in `count` | Smaller | `cidr_block = var.big ? … : …` is just as knowable. Refusing it would be arbitrary, and the types are needed anyway |

## What is read

- `condition ? a : b`, nested or in brackets, in any setting, local, output,
  module argument, list, object or string template.
- `== !=`, `< > <= >=`, `&& || !`, with Terraform's order of precedence.

## The rules, each checked against Terraform 1.9.8 and 1.17.3

**The condition** must come out true or false. `"true"` and `"false"` count.
A number, null or any other text is refused, as Terraform does.

**`==` and `!=`**
- They compare type as well as value: `1 == "1"` is false.
- Anything can be compared with null.
- Lists and objects are refused. Terraform's answer depends on hidden types:
  a `list(string)` is never equal to `[]`.
- Another resource's value is refused. It may not exist until AWS makes it.

**`< > <= >=`** take numbers, and text that is a number.

**Fractions** that come out too close to call are refused. Terraform keeps
far more digits than Python, so `0.1 + 0.2 == 0.3` is true there.

**`&&` and `||`** stop at the left side when it settles the answer, as
Terraform has since 1.12. `!` needs true or false.

**The branch that isn't chosen**
- Terraform turns both branches into one type: `true ? 1 : "a"` is `"1"`. So
  does the engine. Two types that don't mix (a list and text) are refused.
- A failure in it doesn't matter: `length(x) > 0 ? x[0] : ""` works.
- Unless Terraform reads it anyway: an undeclared name, a variable with no
  value, `count.index` outside `count`, or a counted resource with no index
  is still refused.
- If its type can't be known (a `data` value, say), the result is used only
  when that type couldn't change it: text and null. A number is refused.

## What had to become exact first

- **Variable types.** `map(string)` turns `{ a = 1 }` into `{ a = "1" }`, and
  that decides `var.m["a"] == 1`. Types are now applied all the way down:
  `list`, `set`, `map`, `tuple`, `object` and `optional`. A value that doesn't
  fit its type is refused, as Terraform does.
- **Null variables.** `var.x == null ? … : …` is common. A null can now be
  compared, chosen as a result, or handed to a module. Used directly in a
  setting that matters, it's still refused.

## Not in this ticket

- `for_each`, `dynamic`, `for`, more functions, and `count` on a module.
- `aws_vpc.v.id != null` and comparing another resource's settings.
- Terraform checks things nothing uses; CloudVane still reads only what the
  map needs.
