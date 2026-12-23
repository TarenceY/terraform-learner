# Draw a network that has no servers yet

Issue #46. Approved by the owner on 2026-12-23.

## Why
AI answers to "make me a VPC" often stop at the network, with no
`aws_instance`. Two in the corpus (`ai-two-az`, `ai-three-tier`) go through, but
the page shows only "No servers yet". A beginner who pastes one should see their
network, not a dead end.

The scene builder and both map views already cope with zero servers. One check
in `tfsandbox/web.py` returns early, before they run.

## What changes
1. **Map:** it draws whenever there's a VPC, a subnet or a server.
2. **Connections area:** with no servers, the counts and the table give way to:
   "No servers yet, so there are no connections to check. Add an EC2 instance
   (building) to a subnet to see where its traffic goes." "Add a connection" is
   hidden, because it has no server to start from.
3. **Side panel:** "No connections yet", then "They show up here once your
   network has a server. Until then, hover over the map to see what each part
   is." Clicking a fence (network ACL) still shows its rules.
4. **Nothing to draw** (no VPC, subnet or server): still the `empty` error, now
   "Nothing to draw yet. Add a VPC (town) to start your map."

Deleting the last server while editing now redraws the network without it. Before,
the old map stayed under a message.

## Approaches
- **The page works it out from the scene** (`buildings` is empty). Picked: the
  scene JSON keeps its one shape, and only the words around the map change.
- **A "no servers" flag or error from the engine.** It says nothing the scene
  doesn't already, and gives the page a second case to handle.

## Not included
- Drawing security groups that no server uses.
- A button that adds a starter server.
- The page before anything is drawn (the starting card, or a first error) stays
  as it is.

## Tests
`ai-two-az` gives its VPC with the internet gateway, two public subnets, and no
servers or connections; its scene is saved for the web tests, which draw it in 3D
and 2D. A VPC on its own draws too. Existing examples' scenes don't change.
