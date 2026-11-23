from sqlalchemy import Select, func, select
from sqlalchemy.orm import Session


def count_rows(db: Session, stmt: Select) -> int:
    """Count the rows a SELECT would return (ignores ordering)."""
    return db.scalar(select(func.count()).select_from(stmt.order_by(None).subquery())) or 0
