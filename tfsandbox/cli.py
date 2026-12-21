"""tfsandbox command-line entry point: check | watch | fixture."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from . import report, runner
from .model import PlanRefused, from_plan_dict
from .routes import RouteError
from .reach import between, to_internet

DEFAULT_PORT = 443


def _load_model_or_explain(config_dir: Path):
    """Run the live plan pipeline and build a Model, or return (None,
    exit_code) with a friendly message already printed to stderr."""
    try:
        plan = runner.plan_json(config_dir)
    except runner.DataSourceCredentialsError as exc:
        print(str(exc), file=sys.stderr)
        return None, 1
    except runner.TerraformNotFoundError as exc:
        print(str(exc), file=sys.stderr)
        return None, 1
    except runner.TerraformValidationError as exc:
        print(f"Terraform config is invalid:\n{exc}", file=sys.stderr)
        return None, 1
    except runner.TerraformCommandError as exc:
        print(str(exc), file=sys.stderr)
        return None, 1
    try:
        return from_plan_dict(plan), 0
    except (RouteError, PlanRefused) as exc:
        print(exc.message, file=sys.stderr)
        return None, 1


def cmd_check(args: argparse.Namespace) -> int:
    if (args.src or args.dst) and not (args.src and args.dst):
        print("--from and --to must be given together.", file=sys.stderr)
        return 2

    config_dir = Path(args.dir)
    model, code = _load_model_or_explain(config_dir)
    if model is None:
        return code

    if args.src or args.dst:
        label = f"{report.instance_label(model, args.src)} -> {report.instance_label(model, args.dst)}"
        verdict = between(model, args.src, args.dst, port=args.port)
        print()
        print(report.render_check(model, [(label, verdict)], verbose=args.verbose))
        print()
        return 0

    instances = sorted(model.of_type("aws_instance"), key=lambda r: r.address)
    if not instances:
        print(f"No aws_instance resources found in {config_dir}")
        return 0

    verdicts = [
        (report.instance_label(model, instance.address), to_internet(model, instance, port=args.port))
        for instance in instances
    ]

    print()
    print(report.render_check(model, verdicts, verbose=args.verbose))
    print()
    return 0


def cmd_watch(args: argparse.Namespace) -> int:
    from . import watch

    watch.run(Path(args.dir), port=args.port)
    return 0


def cmd_fixture(args: argparse.Namespace) -> int:
    config_dir = Path(args.dir)
    out_path = Path(args.output)

    try:
        plan = runner.plan_json(config_dir)
    except runner.DataSourceCredentialsError as exc:
        print(str(exc), file=sys.stderr)
        return 1
    except runner.TerraformNotFoundError as exc:
        print(str(exc), file=sys.stderr)
        return 1
    except (runner.TerraformValidationError, runner.TerraformCommandError) as exc:
        print(f"Terraform could not plan {config_dir}:\n{exc}", file=sys.stderr)
        return 1

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(plan, indent=2), encoding="utf-8")
    print(f"wrote {out_path}")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="tfsandbox",
        description="Static reachability checks for Terraform plans -- no credentials, nothing deployed.",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    check_p = sub.add_parser("check", help="Check whether every instance in a config can reach the internet.")
    check_p.add_argument("dir", help="Directory containing the Terraform configuration.")
    check_p.add_argument("--port", type=int, default=DEFAULT_PORT, help=f"Destination port (default {DEFAULT_PORT}).")
    check_p.add_argument("-v", "--verbose", action="store_true", help="Show the full gate-by-gate trace, not just the summary.")
    check_p.add_argument(
        "--from",
        dest="src",
        metavar="ADDRESS",
        default=None,
        help="Source instance address (e.g. aws_instance.web). Combine with --to to check "
        "server-to-server reachability instead of internet egress.",
    )
    check_p.add_argument(
        "--to",
        dest="dst",
        metavar="ADDRESS",
        default=None,
        help="Destination instance address (e.g. aws_instance.db). Requires --from.",
    )
    check_p.set_defaults(func=cmd_check)

    watch_p = sub.add_parser("watch", help="Re-run the check on every save, live.")
    watch_p.add_argument("dir", help="Directory containing the Terraform configuration.")
    watch_p.add_argument("--port", type=int, default=DEFAULT_PORT, help=f"Destination port (default {DEFAULT_PORT}).")
    watch_p.set_defaults(func=cmd_watch)

    fixture_p = sub.add_parser("fixture", help="Plan a config and save the resulting JSON as a test fixture.")
    fixture_p.add_argument("dir", help="Directory containing the Terraform configuration.")
    fixture_p.add_argument("-o", "--output", required=True, help="Where to write the plan JSON.")
    fixture_p.set_defaults(func=cmd_fixture)

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
