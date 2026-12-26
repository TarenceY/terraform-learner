# tfsandbox

tfsandbox reads Terraform and tells you whether your EC2 instances can reach
the internet, or each other, and names the setting that blocks the traffic.
It works from the config alone. It needs no AWS credentials and deploys
nothing.

It checks traffic the way AWS does, one gate at a time, and stops at the first
gate that says no:

| Question | Gates |
|---|---|
| Can this instance reach the internet? | subnet → route table → `0.0.0.0/0` route → gateway → (through an internet gateway only: public IP address) → (through a NAT gateway only: NAT subnet route → NAT subnet NACL) → security group → network ACL |
| Can instance A reach instance B? | both subnets → same VPC → A's security group (out) → A's network ACL → B's network ACL → B's security group (in) |

Network ACLs are checked both ways: the request must be allowed out, and the
reply must be allowed back in on ports 1024-65535, because NACLs keep no
record of the request.

## The web visualiser: CloudVane

CloudVane is the website: a static page where you paste Terraform and see
where your traffic stops, drawn as a small town. Every connection is one
attempt to get traffic from one place to another. (The Python package and
the `tfsandbox` CLI keep their name.)

Every label leads with the AWS term and puts the analogy word in brackets,
so the picture helps you remember the AWS name: VPC (town), public subnet
(neighbourhood with a road out), private subnet (neighbourhood), EC2
instance (building), security group (turnstile), network ACL (fence), route
table (road signs), 0.0.0.0/0 route (road out of town), internet gateway
(town gate), public IP address (return address), NAT gateway (exit booth). The internet is a globe whose label
never fades.

The site opens on a short **home page** (`index.html`): what CloudVane does,
a picture of the three-tier example drawn by the real 3D map (made when the
site is built, so the page runs no script and loads no engine), four steps
(the last: bring a whole project with your own modules),
and two ways in: **Start the first lesson** and **Open the explorer**. The
picture links to the three-tier example.
Home is laid out as a hero, the steps, the AWS terms, and a closing band.

The whole site is dark. It uses the CloudVane logo from `docs/brand/`. The
fonts are Outfit and JetBrains Mono, served by the site itself from the
`@fontsource-variable/outfit` and `@fontsource/jetbrains-mono` packages
(SIL Open Font License), so no page asks another site for a font.

The work happens on three pages, linked in the header as Home · Learn ·
Examples · Your Terraform. All have the same three columns: the Terraform on
the left, the map and a connections table in the middle, and a panel on the
right.

- **Learn** (`learn.html`) is for someone new to Terraform: a five-step
  lesson that gets a server online, then a challenge. The words sit above the
  code. The engine checks each step's goals on every run, and Next opens once
  they're met. A hint and **Show me** are always there. Progress is kept in
  this browser, apart from your draft.

- **Examples** (`examples.html`) shows one of five examples (three-tier,
  guarded-db, nacl-trap, broken-net, three-tier-modules), read-only. The last
  is three-tier split into a `network` and a `web` module, with variables,
  outputs and `terraform.tfvars`; its one stopped connection is in
  `modules/web/main.tf`. Choose one with the picker
  in the header, or open a link such as `examples.html#nacl-trap`.
  **Copy to edit** opens Your Terraform with that example as your draft, and
  asks first if that would replace a draft you wrote. Old
  `explore.html#example=three-tier` links still work: they forward to
  Examples.
- **Your Terraform** (`explore.html`) is always editable and holds a whole
  project, not one file. Module chips run along the top and each module's
  file tabs sit under them. **Import folder** reads a folder of your own:
  only `.tf`, `terraform.tfvars` and `*.auto.tfvars` files are kept;
  `.terraform/`, `.git/` and state files are skipped. **+ File** adds a
  file. A red dot marks the module and file holding the rule that stops a
  connection. Your project is kept for the browser tab, and the map redraws
  a moment after you stop typing. While it is empty, a starting card points
  to the examples. Local modules (`source = "./..."`), `variable`, `locals`,
  `output`, `terraform.tfvars` and the functions `cidrsubnet`, `concat`,
  `lookup`, `merge`, `tostring`, `length` and `slice` are followed.
  `count` on resources (0 to 20 copies, each its own resource `name[0]`,
  `name[1]`), `count.index`, `[n]`, `[*]` and number arithmetic
  (`+ - * / %` with brackets) are read too, and so are conditionals
  (`a ? b : c`) with `== != < > <= >= && || !`, when the condition can be
  worked out from the code. `data` blocks are read but
  never looked up: a `data.` value is fine in names, tags, `ami`,
  `instance_type`, `availability_zone` and similar, and is refused anywhere
  it would change how traffic flows. Registry and git modules,
  `for_each`, `dynamic`, any other function, and a condition that can't be
  worked out are refused, naming the construct, file and line.
  A reference to a resource that isn't declared (a typo such as
  `aws_subnet.nope.id`) is refused too, naming it, the file and the line,
  wherever the map reads the reference: attributes of drawn resources,
  locals, `count`, and the module outputs and inputs it follows. A declared
  resource that isn't drawn (an S3 bucket) is still fine to reference.
- **The code editor** has HCL colouring. The **Hide** button gives the map
  the editor's room, and **Code** brings it back.
- **The map** shows your network: VPCs, subnets and servers. A red ✕ marks
  each place where traffic stops, with a count when several connections
  stop there. Two views, switched by the 3D and 2D buttons above the map
  (your choice is remembered): **3D** (the default) draws an isometric town
  of platforms, buildings, fences and roads, and **2D** draws the same
  network flat. Both sit on a dark, gridded ground in AWS colours: a VPC
  floor has a purple edge, public subnets are green, private subnets are
  blue, and servers are buildings with orange (EC2) roofs. Labels are light
  with a dark outline, so they stay readable over any colour. The internet
  gateway is a town gate: an archway a little way along the road out of the
  VPC, with the road running through it, in both views. A VPC with no
  internet gateway has a closed wall instead. Red still marks where a trip
  stopped, and green marks an arrival. A fold-out legend explains the roads,
  fences, lights and the town gate.
  Click a turnstile (security group) to step inside that server's room and
  see its rules. If the connection you picked starts or ends at that server,
  the panel keeps showing the connection; otherwise it shows the server's
  rules. Click a fence (network ACL) to see its rules in the panel.
  The map opens fitted, so you see the whole network with no scrolling. Use
  the **+**, **−** and **Fit** buttons in its corner to zoom in, zoom out and
  fit it again, or hold Ctrl and scroll (or pinch) over the map. Drag to move
  around. Small labels fade out when you zoom out and come back as you zoom in.
  When a connection is stopped by a server's security group, the map zooms
  into that server and lifts its roof. The server room shows the group's
  rules as plaques on the walls, **In** on one side and **Out** on the other,
  and you watch the train get turned away at the door. A dashed slot shows
  the rule that is missing. When a connection gets through, the rule that
  let it in lights up. "Back to the city" (or Escape) takes you out.
- **The connections table** under the map has one row per connection: from,
  to, port and the verdict. Click a row, or reach it with Tab and press
  Enter, to select it. Escape deselects. **Add a connection** below the table
  lets you try any pair of servers and a port. After an edit, a **What
  changed** line above the table says how many connections now arrive or are
  now blocked, and their rows light up briefly. A network with no servers
  still draws on the map; a note here says to add one to see connections.
- **The panel** shows the selected connection: the verdict, then the checks
  the engine runs, in order: subnet (neighbourhood), route table (road
  signs), 0.0.0.0/0 route (road out of town), internet gateway (town gate),
  then the server's public IP address (return address), or, for a connection
  out through a NAT gateway, the NAT subnet route and
  NAT subnet NACL checks (the exit booth's own road out and fence), security
  group (turnstile) and network ACL (fence). The checks stop at the first
  "no". **How to fix it** gives the change to make, and **Think of it
  like...** gives the same reason as an analogy.
- **The highlight**: when a connection is blocked by a resource in your
  Terraform, that resource's block is highlighted in the editor and scrolled
  into view. If you edit the text afterwards the highlight goes away until
  the map redraws, and when there is no block to show (for example, a route
  table that isn't in the Terraform) the panel says what is missing.

The Python engine runs in your browser through
[Pyodide](https://pyodide.org). Your Terraform never leaves the page. The
page downloads Pyodide from its CDN and the HCL parser from PyPI, and nothing
else.

Build it with Node 20.19 or newer (22.13 or newer on Node 22). `npm install`
fetches CodeMirror, which is bundled into the page, esbuild, which bundles it,
and jsdom, which draws the home page's picture at build time:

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

### Lessons

A lesson is a folder in `lessons/`: `lesson.json` holds the words, goals and
hints, and `.tf` files hold the code each part starts from and each answer.
`tests/test_lessons.py` runs every lesson through the engine: the code before
a step must miss its goals, and its answer must meet them. Goals are checked
by `tfsandbox/challenge.py`. Learn opens `first-lesson`; there's no way to pick
another one yet.

### What it understands

`aws_vpc`, `aws_subnet`, `aws_internet_gateway`,
`aws_internet_gateway_attachment`, `aws_nat_gateway`,
`aws_eip`, `aws_eip_association`, `aws_route_table`, `aws_default_route_table`, `aws_route`,
`aws_route_table_association` and `aws_main_route_table_association`,
`aws_security_group` with `aws_security_group_rule` and
`aws_vpc_security_group_ingress_rule` / `_egress_rule`, `aws_network_acl`
with `aws_network_acl_rule` and `aws_network_acl_association`, and
`aws_instance`. A separate `aws_route` is read as a route on its table; a
table can't use both styles.

A subnet with no route table association uses its VPC's main route table. AWS
makes that table with the VPC, and it has no route to the internet until the
code adds one: with an `aws_route` on `aws_vpc.main.main_route_table_id`, with
an `aws_default_route_table`, or by making another table the main one with an
`aws_main_route_table_association`. All three are read. If the code doesn't
settle which table is meant, it's refused.

A server that goes out through an internet gateway needs a public IPv4
address. An `aws_eip` gives it one, on its own or through an
`aws_eip_association`. One Elastic IP given to two things is refused. Otherwise its own
`associate_public_ip_address` decides, and if that isn't set, the subnet's
`map_public_ip_on_launch`. A server with a `launch_template` is refused unless
it sets `associate_public_ip_address` itself, because the template may decide
and CloudVane can't read it.

Only the gateway that the `0.0.0.0/0` route names counts. An internet gateway
goes in `gateway_id`: in `nat_gateway_id` it's blocked. It also has to be
attached to the route table's own VPC, by its `vpc_id` or by an
`aws_internet_gateway_attachment`: a gateway attached to another VPC, or to none,
is blocked. If the code doesn't settle which VPC that is, it's refused.

It reads local modules (`source = "./..."`), variables (a value from
`terraform.tfvars` first, then the `module` block, then the default),
`locals` and `output`s, and the functions `cidrsubnet`, `concat`, `lookup`,
`merge`, `tostring`, `length` and `slice`. `count` on resources is read
(0 to 20 copies, each its own resource `name[0]`, `name[1]`), along with
`count.index`, `[n]`, `[*]` and number arithmetic (`+ - * / %` with
brackets). The command line refuses `count` for now; the browser page reads
it.

Conditionals (`a ? b : c`) are read anywhere, with `== != < > <= >=` and
`&& || !`, when the condition can be worked out from the code. They follow
Terraform's own rules: `1 == "1"` is false, and both results are turned into
one type. So a variable's `type` is applied all the way down, and a value that
doesn't fit it is refused. A condition is refused, by name, when it depends on
a `data` value or another resource's setting, compares lists or objects, or
compares fractions too close to call.

`data` blocks are read but never looked up: a `data.`
value is fine in names, tags, `ami`, `instance_type`, `availability_zone` and
similar, and is refused anywhere it would change how traffic flows.

It refuses, with a "not supported yet" message naming the construct, the
file, the line and the module, anything it can't read truthfully: registry
and git modules, `for_each`, `dynamic` blocks, `count` on a module,
functions other than those listed, and resource
types that change routing or filtering but aren't modelled (for example
`aws_default_network_acl` and VPC peering). Other resource types
(an S3 bucket, say) are listed as not drawn and otherwise ignored.

A reference to a resource that isn't declared (a typo such as
`aws_subnet.nope.id`) is refused too, naming it, the file and the line,
wherever the map reads the reference: attributes of drawn resources,
locals, `count`, and the module outputs and inputs it follows. A declared
resource that isn't drawn (an S3 bucket) is still fine to reference.

A block in the wrong place is refused too, naming it, the file and the line:
a `resource` (or another top-level block with a name) inside another block,
and a top-level block Terraform doesn't have, such as a bare `ingress { }`.
So is a block that a drawn resource doesn't have, such as a misspelt
`ingres { }`, or a network rule in a resource that doesn't take one.

A setting a drawn resource doesn't have, such as a misspelt `cidr_bloc`, is
refused the same way, including inside its blocks and its lists of rules.
Real settings the map doesn't use are fine. The list of real ones is
`tfsandbox/settings.py`, taken from the AWS provider's own schema, v3 to v6.
To add a newer provider's settings, follow the steps in
`tools/aws_settings.py`.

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

The command line refuses `count` and `for_each` for now (the browser page reads `count`).

## Tests

```bash
pip install -e .
python -m pytest -q
```

After pulling, re-run `pip install -e .` in the venv (`.venv\Scripts\pip` on Windows, `.venv/bin/pip` on Mac and Linux). Dependencies change, and the tests import them.

## Honest limits

It shows only what your Terraform can prove: whether traffic is allowed, and
where it stops. It doesn't measure load, speed or cost.
