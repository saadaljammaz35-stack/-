"""Operator CLI — run on the server, never exposed over HTTP.

There is deliberately no default administrator and no default password. The
first admin registers through the normal sign-up flow and is then promoted
here by someone with shell access to the deployment:

    python -m bayyinah_api.cli grant-role you@example.org admin
    python -m bayyinah_api.cli revoke-role you@example.org admin
    python -m bayyinah_api.cli list-staff
    python -m bayyinah_api.cli sync-models [--deep]

Every change is written to the append-only audit log (actor = none, via = cli).
The admin console additionally requires the account to enable TOTP MFA before
any admin endpoint answers.
"""

from __future__ import annotations

import argparse
import sys

from sqlalchemy import select
from sqlalchemy.orm import Session

from .core.audit import audit
from .core.db import session_scope
from .core.models import Role, User, UserRole

STAFF_ROLES = ("admin", "researcher", "privacy_officer")


def _user(db: Session, email: str) -> User:
    u = db.execute(select(User).where(User.email_normalized == email.lower())).scalar_one_or_none()
    if u is None:
        raise SystemExit(f"no account for {email!r} — register it through the app first")
    return u


def cmd_role(args: argparse.Namespace, grant: bool) -> int:
    with session_scope() as db:
        u = _user(db, args.email)
        role = db.execute(select(Role).where(Role.name == args.role)).scalar_one()
        link = db.get(UserRole, (u.id, role.id))
        if grant and link is None:
            db.add(UserRole(user_id=u.id, role_id=role.id, granted_by=None))
        elif not grant and link is not None:
            db.delete(link)
        else:
            print(f"nothing to do: {args.email} {'already has' if grant else 'does not have'} {args.role}")
            return 0
        audit(db, f"cli.role_{'grant' if grant else 'revoke'}", actor_id=None, actor_role="operator",
              target_type="user", target_id=u.id, meta={"role": args.role, "via": "cli"})  # fmt: skip
    print(f"{'granted' if grant else 'revoked'} {args.role} {'to' if grant else 'from'} {args.email}")
    if grant and args.role == "admin":
        print("note: the admin console requires this account to enable two-step verification (TOTP) first.")
    return 0


def cmd_list(_: argparse.Namespace) -> int:
    with session_scope() as db:
        rows = db.execute(
            select(User.email, Role.name, User.mfa_enabled, User.status)
            .join(UserRole, UserRole.user_id == User.id)
            .join(Role, Role.id == UserRole.role_id)
            .where(Role.name.in_(STAFF_ROLES))
            .order_by(User.email)
        ).all()
    if not rows:
        print("no staff roles granted yet")
    for email, role, mfa, status in rows:
        print(f"{email:40s} {role:16s} mfa={'on' if mfa else 'off'} status={status}")
    return 0


def cmd_sync(args: argparse.Namespace) -> int:
    from .http.routes.admin import sync_registry

    with session_scope() as db:
        sync_registry(db, deep=args.deep)
        audit(db, "cli.models_sync", actor_id=None, actor_role="operator", meta={"deep": args.deep, "via": "cli"})
    print("model registry synced")
    return 0


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="python -m bayyinah_api.cli", description=__doc__,
                                formatter_class=argparse.RawDescriptionHelpFormatter)  # fmt: skip
    sub = p.add_subparsers(dest="cmd", required=True)
    for name in ("grant-role", "revoke-role"):
        sp = sub.add_parser(name)
        sp.add_argument("email")
        sp.add_argument("role", choices=STAFF_ROLES)
    sub.add_parser("list-staff")
    sp = sub.add_parser("sync-models")
    sp.add_argument("--deep", action="store_true", help="re-hash weight files (slow)")
    args = p.parse_args(argv)
    if args.cmd == "grant-role":
        return cmd_role(args, grant=True)
    if args.cmd == "revoke-role":
        return cmd_role(args, grant=False)
    if args.cmd == "list-staff":
        return cmd_list(args)
    return cmd_sync(args)


if __name__ == "__main__":
    sys.exit(main())
