# The VPC's default and main route table

Issue #47. On 2026-12-23 the owner asked for this to be built and merged
without a separate design approval.

## Why
AWS makes one route table with every VPC, its **default** table. It starts as
the VPC's **main** table: the one every subnet uses when it has no route table
association of its own. Gate 2 took "no association" to mean "no internet
route". That's only true while nothing edits the main table, and HashiCorp's
two-tier example (`provider-aws-two-tier`) does exactly that.

## What is read
1. `aws_vpc.main.main_route_table_id` and `.default_route_table_id`, as the
   `route_table_id` of an `aws_route`, an `aws_route_table_association` or an
   `aws_main_route_table_association`.
2. `aws_default_route_table`: a table like any other. Its VPC is the one whose
   id it takes.
3. `aws_main_route_table_association`: makes another table the main one.

## What changes
- **Gate 2** falls back to the main table. If the code says something about that
  table, the gate passes and the next gates read its routes. If not, the trip
  stops at "Route table" with the same words as today.
- **The table nobody wrote.** When the code only names it through the VPC, the
  model gets a table for it, called "aws_vpc.main's main route table". A gate
  that stops there points at the `aws_route` that wrote the `0.0.0.0/0` route,
  or at the VPC when there's none, so there are always lines to highlight.
- **On the map** nothing new is drawn. A subnet whose main table leads to the
  internet gateway is a public subnet with a road out. Its card says "The VPC's
  main route table", or names the table when it has a block of its own.
- **Lesson goals:** `has_route` counts these tables too.
- The command line reads all of this from a plan as well. It ignored these
  resources before.

## What is refused
Naming the resource and line:
- `main_route_table_id` when an `aws_main_route_table_association` gives that
  VPC a different main table. It means the old table on the first apply and the
  new one afterwards, so the text doesn't settle it.
- An `aws_route` that names the table through the VPC while an
  `aws_default_route_table` manages it. That resource clears the table's routes
  when it's created, and Terraform may do the two in either order. Naming
  `aws_default_route_table.x.id` settles it.
- Two `aws_default_route_table`s, or two `aws_main_route_table_association`s, for
  one VPC.
- One of them that doesn't name a VPC in the code, or a main table that isn't in
  the code or is in another VPC.
- In a plan: a route table that could be one of several.

## Approaches
- **One more table in the model, made only when the code mentions it.** Picked:
  every gate after gate 2 already reads tables, and no existing verdict moves.
- **A table for every VPC, always.** Simpler to describe, but a subnet with no
  association would then stop at "Default route" instead of "Route table",
  which changes the first lesson.
- **Keep the routes on the VPC itself.** The gates would need a second shape.

## Not included
- A subnet in a VPC that isn't in the code (a typed id, or `aws_default_vpc`).
  Its main table can't be read, and the trip still stops at "Route table".
- `aws_default_network_acl` and `aws_default_security_group` stay refused.
