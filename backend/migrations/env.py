from alembic import context

from app.database import create_db_engine, database_url
from app.models import Base

# In SQLite, altering a table means recreating it. With foreign keys on, dropping
# the old table would cascade to the rows that point to it.
engine = create_db_engine(database_url(), enforce_foreign_keys=False)

try:
    with engine.connect() as connection:
        context.configure(
            connection=connection,
            target_metadata=Base.metadata,
            render_as_batch=True,
            transactional_ddl=True,
            compare_server_default=True,
            autogenerate_plugins=[
                "alembic.autogenerate.*",
                "alembic.ext.checkconstraint_byname",
            ],
        )
        with context.begin_transaction():
            context.run_migrations()
finally:
    engine.dispose()
