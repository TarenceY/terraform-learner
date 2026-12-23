# Main route table Implementation Plan

**Goal:** `provider-aws-two-tier` goes through, and a subnet with no association follows its VPC's main route table.

**Architecture:** Both readers write a VPC's table as `aws_vpc.v.main_route_table_id` (or `.default_route_table_id`) in `refs`. `routes.fold_routes` turns those into one `aws_default_route_table` resource per VPC, written or made up, before it folds. `gates.main_route_table` finds the main one.

**Spec:** `docs/superpowers/specs/2026-12-23-main-route-table-design.md`

- [x] **Task 1: settings.** Add both types to `SUPPORTED_TYPES`; refresh `settings.py` with `tools/aws_settings.py` from the eight provider versions it lists. Only the new types may appear in the diff.
- [x] **Task 2: tests.** New `tests/test_main_route_table.py`: every way of writing the table, for a public server and one behind a NAT gateway; the stop's gate and lines; every refusal; the scene; goals; and the plan path.
- [x] **Task 3: engine.** `hcl.py`, `model.py`, `routes.py`, `gates.py`, `reach.py`, `scene.py`, `challenge.py`, until they pass.
- [x] **Task 4: corpus.** `provider-aws-two-tier` in `passing.txt`; regenerate `SCORE.md`.
- [x] **Task 5: real plans.** Compare both readers on plans made by Terraform itself.
- [x] **Task 6: page and docs.** A card test for a public subnet on the main table; README; CLAUDE.md's "next in Lane B".
