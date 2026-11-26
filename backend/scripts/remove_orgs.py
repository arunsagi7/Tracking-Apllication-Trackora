"""Remove test / dummy organizations and everything that belongs to them.

Nothing else is touched: only rows that belong to the chosen organizations (directly, or through
their users, employees, departments, sessions, ...) are deleted. The platform organization (the one
that holds a SUPER_ADMIN account) can never be removed.

Usage (from backend/):
  python scripts/remove_orgs.py                       # list organizations, delete nothing
  python scripts/remove_orgs.py --slug demo --slug t1 # preview what would be deleted
  python scripts/remove_orgs.py --slug demo --confirm # actually delete (asks you to type DELETE)

Files saved on disk for those organizations (screenshots, recordings), if any, are not removed.
"""
import argparse
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlalchemy import MetaData, and_, func, or_, select, tuple_  # noqa: E402

from app.database.session import engine  # noqa: E402


def list_orgs(conn, md) -> None:
    orgs, users, emps = md.tables["organizations"], md.tables["users"], md.tables["employees"]
    u = dict(conn.execute(select(users.c.organization_id, func.count()).group_by(users.c.organization_id)).all())
    e = dict(conn.execute(select(emps.c.organization_id, func.count()).group_by(emps.c.organization_id)).all())
    platform = platform_org_ids(conn, md)
    rows = conn.execute(select(orgs.c.id, orgs.c.name, orgs.c.slug, orgs.c.status).order_by(orgs.c.created_at)).all()
    print(f"{'Name':<28}{'Slug':<24}{'Status':<12}{'Users':>6}{'Employees':>11}")
    print("-" * 81)
    for r in rows:
        tag = "  <- platform (protected)" if r.id in platform else ""
        print(f"{r.name[:27]:<28}{r.slug[:23]:<24}{str(r.status):<12}{u.get(r.id, 0):>6}{e.get(r.id, 0):>11}{tag}")
    print("-" * 81)
    print(f"Total: {len(rows)} organizations")


def platform_org_ids(conn, md) -> set:
    users = md.tables["users"]
    return set(conn.scalars(select(users.c.organization_id).where(users.c.role == "SUPER_ADMIN")).all())


def _in(cols, values):
    if len(cols) == 1:
        return cols[0].in_([v[0] for v in values])
    return tuple_(*cols).in_(values)


def collect(conn, md, org_ids) -> dict:
    """Primary keys of every row that belongs to the given organizations (followed through foreign keys)."""
    org_keys = [(i,) for i in org_ids]
    doomed: dict[str, set] = defaultdict(set)
    doomed["organizations"] = set(org_keys)

    # 1. Rows that carry the organization id themselves.
    for table in md.sorted_tables:
        pk = list(table.primary_key.columns)
        if table.name == "organizations" or not pk or "organization_id" not in table.c:
            continue
        rows = conn.execute(select(*pk).where(table.c.organization_id.in_(org_ids))).all()
        doomed[table.name] |= {tuple(r) for r in rows}

    # 2. Rows that hang off those rows through a required (or cascading) foreign key.
    changed = True
    while changed:
        changed = False
        for table in md.sorted_tables:
            pk = list(table.primary_key.columns)
            if not pk:
                continue
            for fk in table.foreign_key_constraints:
                cascade = (fk.ondelete or "").upper() == "CASCADE"
                required = all(not e.parent.nullable for e in fk.elements)
                if not (cascade or required):
                    continue  # optional link (e.g. "edited by"): the row itself is not owned by the target
                target = fk.referred_table
                keys = list(doomed.get(target.name, ()))
                if not keys:
                    continue
                ref_cols = [e.column for e in fk.elements]
                local_cols = [e.parent for e in fk.elements]
                target_pk = list(target.primary_key.columns)
                for i in range(0, len(keys), 5000):
                    chunk = keys[i:i + 5000]
                    if [c.name for c in ref_cols] == [c.name for c in target_pk]:
                        values = chunk
                    else:  # FK to another unique key, e.g. (id, organization_id)
                        values = [tuple(r) for r in conn.execute(select(*ref_cols).where(_in(target_pk, chunk))).all()]
                    if not values:
                        continue
                    cond = _in(local_cols, values)
                    if "organization_id" in table.c and table.name != "organizations":
                        # never reach into another organization's rows
                        cond = and_(cond, table.c.organization_id.in_(org_ids))
                    found = {tuple(r) for r in conn.execute(select(*pk).where(cond)).all()}
                    new = found - doomed[table.name]
                    if new:
                        doomed[table.name] |= new
                        changed = True
    return {k: v for k, v in doomed.items() if v}


def delete(conn, md, doomed) -> None:
    for table in reversed(md.sorted_tables):
        keys = list(doomed.get(table.name, ()))
        pk = list(table.primary_key.columns)
        for i in range(0, len(keys), 5000):
            chunk = keys[i:i + 5000]
            cond = pk[0].in_([k[0] for k in chunk]) if len(pk) == 1 else or_(
                *[and_(*[c == v for c, v in zip(pk, k)]) for k in chunk])
            conn.execute(table.delete().where(cond))


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--slug", action="append", default=[], help="organization slug to remove (repeatable)")
    ap.add_argument("--confirm", action="store_true", help="really delete (otherwise preview only)")
    args = ap.parse_args()

    md = MetaData()
    with engine.begin() as conn:
        md.reflect(bind=conn)
        if not args.slug:
            list_orgs(conn, md)
            print("\nNothing deleted. Pass --slug <slug> to preview removing an organization.")
            return 0

        orgs = md.tables["organizations"]
        found = conn.execute(select(orgs.c.id, orgs.c.slug, orgs.c.name).where(orgs.c.slug.in_(args.slug))).all()
        missing = set(args.slug) - {r.slug for r in found}
        if missing:
            print(f"Unknown slug(s): {', '.join(sorted(missing))}. Run without --slug to see the list.")
            return 1
        protected = platform_org_ids(conn, md)
        blocked = [r.slug for r in found if r.id in protected]
        if blocked:
            print(f"Refusing: {', '.join(blocked)} holds a SUPER_ADMIN account (platform organization).")
            return 1

        doomed = collect(conn, md, [r.id for r in found])
        print("Organizations: " + ", ".join(f"{r.name} ({r.slug})" for r in found))
        print("Rows that would be deleted:")
        for name in sorted(doomed):
            print(f"  {name:<40}{len(doomed[name]):>8}")

        if not args.confirm:
            print("\nPreview only, nothing deleted. Add --confirm to delete.")
            return 0
        if input("\nType DELETE to remove these organizations permanently: ").strip() != "DELETE":
            print("Cancelled, nothing deleted.")
            conn.rollback()
            return 1
        try:
            delete(conn, md, doomed)
        except Exception as exc:  # roll back everything; nothing is half-deleted
            conn.rollback()
            print(f"Stopped, nothing deleted: another record still points at this data ({type(exc).__name__}).")
            print(str(getattr(exc, "orig", exc)).splitlines()[0])
            return 1
    print("Done. The organizations above and all their data were removed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
