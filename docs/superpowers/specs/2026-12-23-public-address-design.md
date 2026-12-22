# Public address, and the default route's own target

Date: 2026-12-23. Status: waiting for the owner's OK.

## Why

CloudVane says "arrives" for two kinds of config that real AWS would block.
The rule is "exact or refused", and a wrong "arrives" teaches something false.

1. **No public address.** Traffic through an internet gateway needs a public
   IPv4 address on the server. AWS: "To enable communication over the
   internet for IPv4, your instance must have a public IPv4 address." The
   engine never looks.
2. **A borrowed gateway.** When the `0.0.0.0/0` route names no gateway, the
   engine uses any gateway the route table mentions. So `8.8.8.0/24` to the
   gateway plus a `0.0.0.0/0` route with no target counts as a way out. An
   internet gateway written in `nat_gateway_id` (or even
   `vpc_peering_connection_id`) passes too. The lesson goal `has_route` can be
   met the same wrong way.

Both were reproduced on `25-first-lesson` (e8e66ef).

## What a visitor sees

A new check, straight after the internet gateway:

    ✓ Internet gateway (town gate)
    ✕ Public IP address (return address)        Stopped here · check 5 of 7
        This server has no public IP address. An internet gateway only
        carries traffic for servers that have one, because replies need a
        public address to come back to.
        How to fix it: set associate_public_ip_address = true on
        aws_instance.web, or map_public_ip_on_launch = true on
        aws_subnet.public.

- **Headline:** "✕ Blocked: web has no public IP address (return address)".
- **Think of it like...:** "A public IP address is like the return address on
  a letter. The town gate is open, but with no return address the internet
  has nowhere to send the reply."
- **On the map** the ✕ sits at the town gate, because that's where AWS drops
  the traffic. The editor highlights the server's block.
- A trip through a NAT gateway (exit booth) never shows this check: the NAT
  gateway uses its own address.
- A subnet stays "public" by its route alone, as AWS defines it.

## Part 1: the public address check

New gate `Public address` in `gates.py`. `reach.to_internet()` runs it after
`Gateway`, only when the gateway is an internet gateway. First match wins:

1. An `aws_eip` with `instance`, or an `aws_eip_association` with
   `instance_id`, pointing at this server: passes.
2. The server's own `associate_public_ip_address`: true passes, false blocks.
   It overrides the subnet both ways.
3. The subnet's `map_public_ip_on_launch`: true passes.
4. Otherwise blocked. AWS's default for a subnet you create is no address.

An `aws_eip` that isn't attached to the server doesn't count.

Refused rather than guessed:

- Either flag set to anything but true, false or null (`"true"` and `"false"`
  are read as Terraform reads them).
- An `aws_instance` with a `launch_template` and no
  `associate_public_ip_address` of its own. The template may give it an
  address, and the engine doesn't read templates.
- Plan files (the CLI): a flag whose value isn't known until apply.

`aws_eip_association` becomes a supported type. Today it's listed as ignored,
which would now cause a wrong "blocked". `aws_eip.network_interface` pointing
at a server's `primary_network_interface_id` is already refused; that stays.

## Part 2: the default route's own target

`default_route_target` reads only the `0.0.0.0/0` route:

| Written on the 0.0.0.0/0 route | Result |
|---|---|
| `gateway_id` = internet gateway | way out, two-way |
| `nat_gateway_id` = NAT gateway | way out, outbound only |
| `gateway_id` = NAT gateway | way out, outbound only (unchanged) |
| `nat_gateway_id` = internet gateway | blocked at `Gateway` |
| a gateway in any other attribute | blocked at `Gateway` |
| no target | blocked at `Gateway` |

The third row stays because AWS accepts it: the provider docs say the API is
"very forgiving" with `gateway_id`, and only warn of a permanent diff. The
docs don't say what AWS does with the fourth row. We block it because an
internet gateway isn't a NAT gateway, so the route has no valid target.

**Plan files.** A plan leaves out a gateway id that isn't known yet and lists
the table's references without saying which route each belongs to. So the
fallback stays there, but narrower. A known-empty attribute appears as `""`
and an unknown one is missing, so the missing attribute says which kind of
gateway to look for. If several gateways would fit, the plan is refused.

`has_route` calls the same function, so it's fixed with no change of its own.

## What changes because of this

Every example relies on the bug: none gives its public server an address.

| Where | Without a change to the file |
|---|---|
| three-tier, guarded-db, three-tier-modules, broken-net | web → internet turns blocked |
| nacl-trap | all five servers stop at the new check, hiding its NACL lesson |
| broken-net `batch` | stops at the new check, not its security group |
| `web/test/configs/` natpriv, twovpc | web, web2 and edge turn blocked |

Fix: add `map_public_ip_on_launch = true` to the public subnets in all of
these. Every verdict then stays as it is today. Also updated:

- the three plan files in `tests/fixtures/`, regenerated with
  `terraform plan`, and the saved `web/test/*.scene.json`;
- `tests/_build.py`'s public network, and three hand-built gate tests that
  use a route shape neither loader produces;
- the check lists in `board.ts`, `panel.ts` and `layout.ts`, the glossary if
  it lists checks, and the README's table and wording.

The first lesson and its challenge already set the subnet flag, so their
verdicts don't change. No corpus snippet changes verdict either: each server
that arrives through an internet gateway already has an address.

## Approaches

1. **Its own check (recommended).** It names the exact missing setting, and
   "a gateway isn't enough, you need an address too" is a classic beginner
   trap worth its own step.
2. **Fold it into the Gateway check.** Fewer files change, but it would say
   "blocked at the internet gateway" when the gateway is fine.
3. **Let it arrive, with a warning.** Nothing turns red, but it still says
   "arrives" for traffic that doesn't.

## Not in this change

- Whether the internet gateway belongs to the same VPC as the route table.
- A public NAT gateway with no Elastic IP.
- One Elastic IP attached to two servers (only one can hold it).
- IPv6. The engine reads IPv4 only.

## Tests

Written first. They assert the outcome and the blocking gate, not the wording.

- Each way to get an address passes; none, an unattached `aws_eip`, and
  `false` over a subnet's `true` are blocked at `Public address`.
- `false` on the server plus an Elastic IP passes.
- A server behind a NAT gateway with no address still arrives, and never
  meets the new gate.
- Every row of the Part 2 table, inline and as `aws_route`, plus `has_route`.
- Every refusal names the resource, and the file and line in the browser.
- Verdicts for examples and lessons are the same before and after.
- Web: the new step shows for an internet gateway trip and not for a NAT trip.

## Order of work

`25-first-lesson` merges first. This branch then rebases onto `master`, and
the plan and the build follow.
