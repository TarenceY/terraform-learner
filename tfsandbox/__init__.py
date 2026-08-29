"""tfsandbox -- a static reachability engine for Terraform plans.

Answers "can this server reach that one, and if not, which gate blocked it?"
using nothing but `terraform plan` output. Never holds AWS credentials,
never applies or destroys anything.
"""

__version__ = "0.1.0"
