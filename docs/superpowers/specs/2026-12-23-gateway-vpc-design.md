# An internet gateway only works for its own VPC

Approved by the owner on 2026-12-23. Follows #59, which listed this as not fixed.

## Why
AWS attaches an internet gateway to one VPC, and it only carries that VPC's
traffic. The engine checked that the `0.0.0.0/0` route names an internet
gateway, but not which VPC the gateway is attached to. So a trip through another
VPC's gateway, or through one attached to nothing, "arrived". A server behind a
NAT gateway had the same problem, because the check on the NAT gateway's own
subnet uses the same function.

## What changes
1. **"Gateway" blocks it.** The gateway must be attached to the route table's own
   VPC. The message says whether it's attached to a different VPC or to none, and
   the gate points at the gateway. A trip through a NAT gateway stops at "NAT
   subnet route" for the same reason. A route table with no `vpc_id` is blocked
   too, because nothing says which VPC it's in.
2. **`aws_internet_gateway_attachment` is read.** It's the other way to attach a
   gateway. It was ignored, so without this a correct setup would be blocked.
3. **One rule, `gates.attached_vpcs`,** also decides the lesson goals
   (`has_gateway`, `has_route`) and the town gate on the map.

## What is refused
Refused while the config is read, naming the resource and line:
- A gateway tied to two different VPCs. AWS allows one.
- For a gateway that a `0.0.0.0/0` route uses:
  - in the page, one side names an `aws_vpc` in the code and the other is a typed
    id (`"vpc-123"`). The text doesn't say whether they're the same VPC;
  - in the page, a gateway with no VPC, next to an attachment whose
    `internet_gateway_id` is a typed id;
  - in the command line, a `vpc_id` or `internet_gateway_id` the plan doesn't
    settle: one that goes through a local or a variable, or could be either of
    two resources, and isn't known yet.

Text that can't be an id, like a reference in quotes (`"aws_vpc.town.id"`), names
no VPC, so it blocks the trip rather than being refused. Beginners write this, and
the lesson has a hint for it.

Two equal typed ids are the same VPC; two different ones aren't. A plan gives the
real id of a VPC that already exists, so there a typed id can be compared.

## Not included
A subnet linked to a route table in another VPC. AWS rejects that, but it's a
separate check.

## Tests
Tests build two VPCs and try each way of attaching the gateway, for a server in a
public subnet and one behind a NAT gateway, from HCL and from a plan. No example,
lesson or corpus verdict may change. Some existing test configs leave out the
route table's `vpc_id`, which AWS requires; they gain one and keep what they
expect.
