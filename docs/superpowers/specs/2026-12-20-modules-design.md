# Modules and multi-file projects: design

Date: 2026-12-20. Owner: TarenceY. Status: approved in conversation. Builds on the two-page split (`2026-12-20-split-pages-design.md`), which ships first. Branch `claude/modules`. Mockup: `mockups/2026-12-20-modules-tabs-mockup.html` (layout B chosen).

## Intent and the why

Today a learner can only paste one `main.tf`. The engine refuses `module` blocks, and it also refuses any `var.` reference, which every module depends on.

The people this is for are **learners with a small project of their own**, usually built while following a course: a root folder plus a few of their own modules under `./modules/`. They want to see that project on the map and find out which servers can reach each other and why not, without first flattening it into one file.

When this ships, Home can say "Paste or import your Terraform…" and show its fourth step, because both will be true.

## Goals

- **Bring the whole project.** Your Terraform holds several files in several folders, all editable and all kept in the draft.
- **Modules work.** The engine reads local modules (`source = "./modules/web"`) along with their variables, locals and outputs, and draws the result like any other network.
- **The stop points at the right file.** When a connection stops, the learner can see which module and file hold the rule, and the lines are highlighted there.
- **Modules can be learned from an example.** A fifth, read-only example is built with modules.

## Non-goals

- Registry and git modules. The page can only fetch Pyodide and PyPI, and those modules lean on `count`, `for_each` and `dynamic` anyway.
- `count`, `for_each`, `dynamic` and `data` blocks. These stay refused, on modules too.
- Drawing modules on the map, for example as areas. Modules only show up in labels, and only when two labels would clash.
- The command-line path that reads `terraform plan` JSON (`tfsandbox/cli.py`, `model.from_plan_dict`). It stays as it is.

## Anti-goals

- **Guessing.** If a value can't be worked out, the engine refuses and names it, as it does today. It never draws something it can't prove.
- **Reading files that aren't Terraform.** Import keeps only `.tf` and `.tfvars` files. In particular, it never reads `terraform.tfstate`, which can hold secrets.
- **Home claiming more than works.** Home only changes in the same release as this feature.
- **A single `main.tf` behaving differently from today.**

## Constraints

- The engine runs in Pyodide in the browser. Terraform never leaves the page, and there is no server.
- The build must keep working on Node ^20.19 || >=22.13. Both test suites must pass: `cd web && npm test` and `python -m pytest -q`.
- Labels read "AWS term (analogy)", with names from `web/src/words.ts`. Dark look roles live in `web/style.css`, and map colours in `web/src/palette.ts`.
- No model names in commits, PRs or code.

## Approaches

1. **Unfold the modules before anything else (picked).** The step that reads Terraform works out every value and copies each module's resources into one list under their full names (`module.web.aws_security_group.app`). The checks and the map receive the same kind of list they get today.
   - Good: the smallest change to code that already works.
   - Costs: the map only knows about modules through resource names.
2. **Teach the whole engine about modules.** Resources would carry the module they belong to, and the checks and the map would understand module boundaries.
   - Good: modules could later be drawn as their own areas.
   - Costs: it touches almost every file, for a picture nobody has asked for. It can be added on top of option 1 later.
3. **Glue the files together and fill in variables as text.** Ruled out: it goes wrong when two modules have a variable with the same name, and stop lines would point at the glued text instead of the real file.

Also ruled out: running real `terraform plan` on a server, because Terraform has to stay in the browser.

The owner picked 1, together with a short list of functions (below).

## The design

### What the engine reads

**Input.** The page sends the project as a list of files, `{path: text}`, using paths relative to the project folder, such as `main.tf`, `terraform.tfvars` and `modules/web/main.tf`. A pasted single file is simply `{"main.tf": text}`.

**Modules are folders.** The root module is the files at the top level. A `module` block's `source` must be a local path (`./…` or `../…`), resolved from the folder of the module that calls it. Modules can call other modules.

**Blocks it understands, in addition to today's:**
- **`variable`:** `default` is used. `type`, `description`, `validation` and `sensitive` are read but have no effect.
- **`locals`:** any number of `locals` blocks, in any file of a module.
- **`output`:** `value` is used and everything else is ignored.
- **`module`:** with a local `source`. Its other arguments are the values for that module's variables. `providers`, `version` and `depends_on` are ignored.
- **`terraform.tfvars` and `*.auto.tfvars`:** these give values to root variables only. They are applied in Terraform's own order: `terraform.tfvars` first, then the `*.auto.tfvars` files alphabetically, with later ones winning.

**Where a variable's value comes from, in order:**
1. For the root module: the tfvars files. For any other module: the `module` block that calls it.
2. The variable's `default`.
3. Otherwise there is no value. If the variable is only used in cosmetic attributes (Name tags and the like, as in today's `COSMETIC_ATTRS`), that's fine and the value is left out. If it matters for traffic, the engine refuses: "`var.app_port` in modules/web has no value. Give it a default, or set it in the module block in main.tf."

**Expressions it can work out:**
- **References:** `var.x`, `local.x`, `module.m.out`, and resource references, both identity (`aws_vpc.main.id`) and literal attributes (`aws_vpc.main.cidr_block`, as today).
- **String templates:** `"${var.env}-web"`.
- **Values:** lists, maps, numbers and booleans.
- **Functions:** `cidrsubnet`, `concat`, `lookup`, `merge` and `tostring`.

Anything else is refused by name, as today. That covers other functions, conditionals (`a ? b : c`, refused by the owner's decision, to add when learners need them), `for` expressions, splats, `count`, `for_each`, `dynamic` and `data`. The refusal names the file, line and module.

**Refusals specific to modules, each with its own plain message:**
- **A non-local `source`:** "`module.vpc` comes from the Terraform Registry, which CloudVane can't download. Copy the module's folder into your project and point `source` at it."
- **A `source` folder that isn't in the project.**
- **`count` or `for_each` on a `module` block.**
- **Modules that call each other in a loop.**
- **An output or local that refers back to itself.**

### Unfolding

- **Names.** Every resource gets its full Terraform name: `module.web.aws_instance.app`, or `module.app.module.sg.aws_security_group.x` for nested modules. Root resources keep their short names, so a single `main.tf` produces exactly what it produces today.
- **References across modules stay references.** When a module output is a resource, such as `output "vpc_id" { value = aws_vpc.main.id }`, then `vpc_id = module.network.vpc_id` in another module becomes a link to `module.network.aws_vpc.main`, just as a direct reference would be.
- **Fixing the code that assumes short names.** A few places check names in the form `type.name`: `gates.py` (internet and NAT gateway targets), `rules.py` (security group references), `describe.py` (falling back to the name), `hcl.py` (`_fill_defaults`) and the reference cleaning in `model.py`. They switch to looking at the resource's type, or to a helper that splits a full name into module, type and name.
- **Labels.** These are unchanged: the Name tag if there is one, else the resource name. Name tags built from variables now get their real value. If two servers would end up with the same label, both get their module's name in front, like `web_a · app`.

### What the engine returns

- **Line spans include the file.** Every span becomes `{file, first, last}`. That covers a stop's lines, the gate's lines, and the resource spans in the scene and in `types.ts`.
- **Errors carry `file` as well as `line` and `address`.**
- **One way to call the engine.** `run()` takes the files as JSON in place of a single text. The page always sends files. The Python tests that call `run(text)` move to `run({"main.tf": text})`, through a small helper in the tests.

### Your Terraform page

This is layout B from the mockup.

- **Module chips.** A row of chips above the tabs reads **root**, then one chip for each module folder, named after the folder (`network`, `web`). With only root, there are no chips.
- **File tabs.** The tabs show the picked module's files: `main.tf` first, then the rest alphabetically. In root, `terraform.tfvars` and any `*.auto.tfvars` files come last.
- **A folder nothing calls** still gets a chip. It has no effect on the map.
- **The draft is the whole project.** It is kept in this browser tab, as today. An old single-text draft is opened as `main.tf`, so nobody loses their work.
- **Import folder.** This picks a folder or accepts one dropped onto the editor. It keeps `.tf`, `.tfvars` and `*.auto.tfvars` files. It skips `.terraform/`, `.git/`, state files and everything else, and says how many files it skipped. It replaces the draft, asking first if there is one. There is a size limit (builder's call, for example 200 files or 1 MB of text), with a clear message when a project is over it.
- **+ File** adds an empty file to the picked module and asks for its name. A file can be deleted from its tab, after a confirm.
- **When a connection stops**, a red dot marks the module chip and the file tab. Picking the stop opens that module and file and highlights the lines, as today.
- **The starting card** (from the split design) gains its **Import folder** button in this release.

### Examples page

- **All examples become folders.** The four current ones stay as a single `main.tf`, and the build copies every `.tf` and `.tfvars` file of each example.
- **A fifth example, built with modules.** It is the three-tier network split into `modules/network` (VPC, subnets, gateways, route tables) and `modules/web` (security groups, servers), called from a root `main.tf` with a `terraform.tfvars`. One connection stops inside `modules/web`, so the red dot and the move to another file can be seen. It's used as a test case too.
- **Read-only, with the same chips and tabs.** **Copy to edit** copies the whole project. The confirm reads "Replace your Terraform (N files) with this example?"

### Home

- **The hero** becomes "Paste or import your Terraform…", as already planned.
- **The fourth step**, proposed wording (my call, the owner can change it):
  > **04 Bring the whole project.** Import a folder with your own modules. CloudVane follows variables and outputs from one module to the next.

## Builder's calls, marked

These are things a sensible builder settles without changing what gets built. Each is marked as my call so the owner can check it.

- How the engine parses expressions: python-hcl2 hands them back as `${…}` strings, so it needs a small parser for the subset above.
- Converting a variable to its declared `type` for strings, numbers and booleans, for example `"80"` to `80` when the type is `number`.
- The size limit for Import folder.
- How + File asks for a name, and how delete works.
- How the page stores the project in session storage, under a new key, moving the old `tfsandbox-draft` across.
- Tests: Python tests for each refusal, each value source, nested modules, outputs that are references, and span files. Web tests for the chips and tabs, import filtering, moving the old draft, and Copy to edit with several files.

## Order of work

1. The two-page split (its own design, approved).
2. The engine: multi-file input, variables, locals, outputs, functions, unfolding, spans with files. With `{"main.tf": text}` it must give exactly the same results as today.
3. The page: chips and tabs, the multi-file draft, Import folder, + File, the red dot moving to the right file.
4. The modules example and Home, in the same release as 2 and 3.
