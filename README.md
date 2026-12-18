# tfsandbox

tfsandbox reads Terraform and tells you whether your EC2 instances can reach
the internet, or each other, and names the setting that blocks the traffic.
It works from the config alone. It needs no AWS credentials and deploys
nothing.

It checks traffic the way AWS does, one gate at a time, and stops at the first
gate that says no:

| Question | Gates |
|---|---|
| Can this instance reach the internet? | subnet → route table → `0.0.0.0/0` route → gateway → (through a NAT gateway only: NAT subnet route → NAT subnet NACL) → security group → network ACL |
| Can instance A reach instance B? | both subnets → same VPC → A's security group (out) → A's network ACL → B's network ACL → B's security group (in) |

Network ACLs are checked both ways: the request must be allowed out, and the
reply must be allowed back in on ports 1024-65535, because NACLs keep no
record of the request.

## The web visualiser: CloudVane

CloudVane is the website: a static page where you paste Terraform and see
where your traffic stops, drawn as a small town. Every trip is one
connection attempt. (The Python package and the `tfsandbox` CLI keep their
name.)

Every label leads with the AWS term and puts the analogy word in brackets,
so the picture helps you remember the AWS name: VPC (town), public subnet
(neighbourhood with a road out), private subnet (neighbourhood), EC2
instance (building), security group (turnstile), network ACL (fence), route
table (road signs), 0.0.0.0/0 route (road out of town), internet gateway
(town gate), NAT gateway (exit booth). The internet is a globe whose label
never fades.

- **The map** shows your network: VPCs, subnets and servers. A red ✕ marks
  each place where trips stop, with a count when several stop there.
  Two views, switched by the City and Plain buttons above the map (your
  choice is remembered): **City** (the default) draws an isometric town of
  platforms, buildings, fences and roads, and **Plain** draws the same
  network flat. Each label leads with the AWS name (subnet, security group,
  network ACL), with the analogy word after it in brackets. A fold-out legend
  explains the roads, fences and lights. Click a turnstile (security group)
  to step inside that server's room and see its rules. If the trip you
  picked starts or ends at that server, the side panel keeps showing the
  trip; otherwise it shows the server's rules. Click a fence (network ACL)
  to see its rules in the side panel.
  The map opens fitted, so you see the whole network with no scrolling. Use
  the **+**, **−** and **Fit** buttons in its corner to zoom in, zoom out and
  fit it again, or hold Ctrl and scroll (or pinch) over the map. Drag to move
  around. Small labels fade out when you zoom out and come back as you zoom in.
  When a trip is stopped by a server's security group, the map zooms into
  that server and lifts its roof. The server room shows the group's rules as
  plaques on the walls, **In** on one side and **Out** on the other, and you
  watch the train get turned away at the door. A dashed slot shows the rule
  that is missing. When a trip gets through, the rule that let it in lights
  up. Where a trip arrives, a pulsing "Look inside" label on the server's
  turnstile means you can click it to open the room. "Back to the city" (or
  Escape) takes you out.
- **The line board** under it gives each trip its own lane. The stations are
  the checks the engine runs, in order: subnet (neighbourhood), route table
  (road signs), 0.0.0.0/0 route (road out of town), internet gateway (town
  gate), then, for a trip out through a NAT gateway, the NAT subnet route and
  NAT subnet NACL checks (the exit booth's own road out and fence), security
  group (turnstile) and network ACL (fence). The line stops at a red ✕ on the
  first "no".
- **Click a trip** to draw its route on the map and see, in the panel, where
  it stopped and why in one sentence. The fix, the Terraform lines
  responsible and a longer explanation are in dropdowns.

"Your Terraform" (`index.html`) redraws a moment after you stop typing, and
keeps your text for the browser tab while you look at the read-only
"Examples" page (`examples.html`).

The Python engine runs in your browser through
[Pyodide](https://pyodide.org). Your Terraform never leaves the page. The
page downloads Pyodide from its CDN and the HCL parser from PyPI, and nothing
else.

Build it:

```bash
cd web && npm install && npm run build
```

Then serve `web/dist` with any static file server, for example:

```bash
python -m http.server 8000 -d web/dist
```

Open <http://localhost:8000>. The first load takes a few seconds while Python
starts. To host it, put `web/dist` on any static host, such as GitHub Pages.

Run the tests:

```bash
cd web && npm test
```

### What it understands

`aws_vpc`, `aws_subnet`, `aws_internet_gateway`, `aws_nat_gateway`,
`aws_eip`, `aws_route_table` and `aws_route_table_association`,
`aws_security_group` with `aws_security_group_rule` and
`aws_vpc_security_group_ingress_rule` / `_egress_rule`, `aws_network_acl`
with `aws_network_acl_rule` and `aws_network_acl_association`, and
`aws_instance`.

It refuses, with a "not supported yet" message naming the construct and its
line, anything it can't read truthfully: `count`, `for_each`, `dynamic`
blocks, modules, data sources, variables, function calls, and resource types
that change routing or filtering but aren't modelled (for example
`aws_route`, `aws_default_network_acl` and VPC peering). Other resource types
(an S3 bucket, say) are listed as not drawn and otherwise ignored.

## The terminal CLI

The original command line tool still works. It runs real `terraform plan`
locally (Terraform must be installed) and reads the plan JSON:

```bash
pip install -e .
tfsandbox check examples/broken-net
tfsandbox check examples/three-tier --from aws_instance.web --to aws_instance.db --port 5432 -v
tfsandbox watch examples/broken-net
```

It never runs `terraform apply` or `destroy`.

## Tests

```bash
pip install -e .
python -m pytest -q
```

After pulling, re-run `pip install -e .` in the venv (`.venv\Scripts\pip` on Windows, `.venv/bin/pip` on Mac and Linux). Dependencies change, and the tests import them.

## Honest limits

It shows only what your Terraform can prove: whether traffic is allowed, and
where it stops. It doesn't measure load, speed or cost.
