"""Skillio: student/parent roles, family links, payer, CT subjects, topics, tasks, mock exams, attempts, AI quota

Revision ID: 0009
"""
import uuid

import sqlalchemy as sa
from alembic import op

revision = "0009"
down_revision = "0008"

SUBJECTS = [("math", "Математика", 1), ("russian", "Русский язык", 2), ("physics", "Физика", 3)]
TOPICS = {
    "math": [
        "Числа и вычисления", "Проценты и пропорции", "Алгебраические выражения", "Уравнения и системы",
        "Неравенства", "Функции и графики", "Прогрессии", "Тригонометрия", "Показательные и логарифмические выражения",
        "Текстовые задачи", "Планиметрия", "Стереометрия",
    ],
    "russian": [
        "Фонетика и орфоэпия", "Лексика и фразеология", "Состав слова и словообразование", "Морфология",
        "Орфография: корни и приставки", "Орфография: суффиксы и окончания", "Правописание НЕ и НИ",
        "Слитное, раздельное и дефисное написание", "Синтаксис словосочетания и простого предложения",
        "Пунктуация в простом предложении", "Пунктуация в сложном предложении", "Культура речи и стилистика",
    ],
    "physics": [
        "Кинематика", "Динамика", "Законы сохранения", "Статика и гидростатика", "Молекулярная физика",
        "Термодинамика", "Электростатика", "Постоянный ток", "Магнитное поле и индукция", "Колебания и волны",
        "Оптика", "Атомная и ядерная физика",
    ],
}


def upgrade() -> None:
    op.alter_column("users", "email", existing_type=sa.String(320), nullable=True)
    op.add_column("users", sa.Column("username", sa.String(40)))
    op.create_index("ix_users_username", "users", ["username"], unique=True)
    op.add_column("users", sa.Column("role", sa.String(10), nullable=False, server_default="student"))
    op.add_column("users", sa.Column("parent_id", sa.Uuid, sa.ForeignKey("users.id", ondelete="SET NULL")))
    op.create_index("ix_users_parent_id", "users", ["parent_id"])

    op.add_column("subscriptions", sa.Column("payer_id", sa.Uuid, sa.ForeignKey("users.id", ondelete="SET NULL")))
    op.add_column("payments", sa.Column("payer_id", sa.Uuid, sa.ForeignKey("users.id", ondelete="SET NULL")))
    op.create_index("ix_payments_payer_id", "payments", ["payer_id"])

    op.drop_column("changelog", "title_en")
    op.drop_column("changelog", "body_en")

    subjects = op.create_table(
        "subjects",
        sa.Column("id", sa.String(30), primary_key=True),
        sa.Column("name", sa.String(80), nullable=False),
        sa.Column("position", sa.Integer, nullable=False),
        sa.Column("exam_minutes", sa.Integer, nullable=False),
        sa.Column("is_active", sa.Boolean, nullable=False),
    )
    topics = op.create_table(
        "topics",
        sa.Column("id", sa.Uuid, primary_key=True),
        sa.Column("subject_id", sa.String(30), sa.ForeignKey("subjects.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("position", sa.Integer, nullable=False),
    )
    op.create_table(
        "tasks",
        sa.Column("id", sa.Uuid, primary_key=True),
        sa.Column("subject_id", sa.String(30), sa.ForeignKey("subjects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("topic_id", sa.Uuid, sa.ForeignKey("topics.id", ondelete="SET NULL"), index=True),
        sa.Column("part", sa.String(1), nullable=False),
        sa.Column("kind", sa.String(10), nullable=False),
        sa.Column("text", sa.Text, nullable=False),
        sa.Column("image_url", sa.String(500), nullable=False),
        sa.Column("options", sa.JSON, nullable=False),
        sa.Column("answer", sa.JSON, nullable=False),
        sa.Column("solution", sa.Text, nullable=False),
        sa.Column("difficulty", sa.Integer, nullable=False),
        sa.Column("points", sa.Integer, nullable=False),
        sa.Column("source", sa.String(200), nullable=False),
        sa.Column("is_published", sa.Boolean, nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_tasks_pick", "tasks", ["subject_id", "is_published"])
    op.create_table(
        "exam_variants",
        sa.Column("id", sa.Uuid, primary_key=True),
        sa.Column("subject_id", sa.String(30), sa.ForeignKey("subjects.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("description", sa.String(1000), nullable=False),
        sa.Column("minutes", sa.Integer, nullable=False),
        sa.Column("task_ids", sa.JSON, nullable=False),
        sa.Column("is_published", sa.Boolean, nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_table(
        "exam_sessions",
        sa.Column("id", sa.Uuid, primary_key=True),
        sa.Column("user_id", sa.Uuid, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("variant_id", sa.Uuid, sa.ForeignKey("exam_variants.id", ondelete="SET NULL"), index=True),
        sa.Column("subject_id", sa.String(30), sa.ForeignKey("subjects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("task_ids", sa.JSON, nullable=False),
        sa.Column("answers", sa.JSON, nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("deadline", sa.DateTime(timezone=True), nullable=False),
        sa.Column("finished_at", sa.DateTime(timezone=True)),
        sa.Column("score", sa.Integer),
        sa.Column("points", sa.Integer, nullable=False),
        sa.Column("max_points", sa.Integer, nullable=False),
        sa.Column("correct", sa.Integer, nullable=False),
        sa.Column("total", sa.Integer, nullable=False),
    )
    op.create_index("ix_exam_sessions_user", "exam_sessions", ["user_id", "started_at"])
    op.create_table(
        "attempts",
        sa.Column("id", sa.Uuid, primary_key=True),
        sa.Column("user_id", sa.Uuid, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("task_id", sa.Uuid, sa.ForeignKey("tasks.id", ondelete="CASCADE"), nullable=False),
        sa.Column("subject_id", sa.String(30), nullable=False),
        sa.Column("topic_id", sa.Uuid, sa.ForeignKey("topics.id", ondelete="SET NULL")),
        sa.Column("session_id", sa.Uuid, sa.ForeignKey("exam_sessions.id", ondelete="CASCADE")),
        sa.Column("source", sa.String(10), nullable=False),
        sa.Column("answer", sa.JSON, nullable=False),
        sa.Column("correct", sa.Boolean, nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_attempts_user_time", "attempts", ["user_id", "created_at"])
    op.create_index("ix_attempts_user_task", "attempts", ["user_id", "task_id"])
    op.create_table(
        "ai_requests",
        sa.Column("id", sa.Uuid, primary_key=True),
        sa.Column("user_id", sa.Uuid, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("task_id", sa.Uuid, sa.ForeignKey("tasks.id", ondelete="SET NULL")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_ai_requests_user_time", "ai_requests", ["user_id", "created_at"])

    op.bulk_insert(subjects, [
        {"id": sid, "name": name, "position": pos, "exam_minutes": 120, "is_active": True} for sid, name, pos in SUBJECTS
    ])
    op.bulk_insert(topics, [
        {"id": uuid.uuid4(), "subject_id": sid, "title": title, "position": i}
        for sid, titles in TOPICS.items() for i, title in enumerate(titles, 1)
    ])


def downgrade() -> None:
    for table in ("ai_requests", "attempts", "exam_sessions", "exam_variants", "tasks", "topics", "subjects"):
        op.drop_table(table)
    op.add_column("changelog", sa.Column("title_en", sa.String(200), nullable=False, server_default=""))
    op.add_column("changelog", sa.Column("body_en", sa.Text, nullable=False, server_default=""))
    op.drop_index("ix_payments_payer_id", "payments")
    op.drop_column("payments", "payer_id")
    op.drop_column("subscriptions", "payer_id")
    op.drop_index("ix_users_parent_id", "users")
    op.drop_column("users", "parent_id")
    op.drop_column("users", "role")
    op.drop_index("ix_users_username", "users")
    op.drop_column("users", "username")
    op.alter_column("users", "email", existing_type=sa.String(320), nullable=False)
